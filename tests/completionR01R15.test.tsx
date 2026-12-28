import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listSessionMemory } from "../src/lib/db";
import { invoke } from "@tauri-apps/api/core";
import { AgentView } from "../src/components/views/AgentView";
import { AgentPanel } from "../src/components/AgentPanel";
import { AgentQuoteActions } from "../src/components/AgentQuoteActions";
import { AGENT_OPTIONS_KEY, FALLBACK_MODELS } from "../src/lib/agentModels";
import { newSession, readSession, type AgentSession, type ChatMessage, type MessageQuote } from "../src/lib/agentConversation";
import type { ToolDoneResp } from "../src/lib/agentStream";
import {
  computeAuthorizedDataVersion,
  createMemoryShareMeta,
  defaultAgentPermissions,
  revokeAllRemotePermissions,
  sanitizeHistoryForRemote,
  saveAgentPermissions,
  updateCategoryPermission,
  isScopePermittedRemotely,
  type AgentPermissions,
  type RemoteTarget,
} from "../src/lib/agentPermissions";
import { resolveSessionReferences, type SessionReference } from "../src/lib/agentSessionReferences";
import { generateBriefSnapshot, DEFAULT_BRIEF_PREFERENCES, type BriefReport } from "../src/lib/briefings";
import { saveWebSearchSource } from "../src/lib/webSearchSettings";
import { todayStr } from "../src/lib/types";
import type { AppState } from "../src/lib/types";
import { useRef } from "react";

const fixture = vi.hoisted(() => ({
  sessions: new Map<string, AgentSession>(),
  start: vi.fn(),
  interrupted: vi.fn(),
  done: null as null | ((r: ToolDoneResp, c: () => boolean) => Promise<void>),
  error: null as null | ((e: unknown) => void),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../src/lib/db", () => ({
  readAgentProfile: vi.fn().mockResolvedValue(JSON.stringify({ name: "鲸鱼娘", avatar: "", instructions: "", memoryEnabled: true })),
  writeAgentProfile: vi.fn().mockResolvedValue(undefined),
  loadAgentSessions: vi.fn(async () => [...fixture.sessions.values()].sort((a, b) => b.updated - a.updated)),
  loadAgentSession: vi.fn(async (id: string) => fixture.sessions.get(id)),
  saveAgentSession: vi.fn(async (s: AgentSession) => { fixture.sessions.set(s.id, structuredClone(s)); }),
  deleteAgentSessions: vi.fn(async (ids: string[]) => { ids.forEach(id => fixture.sessions.delete(id)); }),
  listAgentActions: vi.fn().mockResolvedValue([]),
  listSessionMemory: vi.fn().mockResolvedValue([]),
  saveMemory: vi.fn().mockResolvedValue("mem-id"),
  getUsageDashboard: vi.fn().mockResolvedValue({ total: {}, week: {}, month: {}, days: [] }),
}));
vi.mock("../src/lib/agentStream", () => ({
  AgentStream: class {
    streaming = false;
    start(history: unknown, tools: unknown, callbacks: { done: NonNullable<typeof fixture.done>; error: typeof fixture.error; delta: (text: string) => void }, options: unknown, research?: unknown, context?: number) {
      this.streaming = true;
      fixture.start(history, tools, options, ...(research ? [research] : []), ...(context ? [context] : []));
      fixture.done = (result, current) => { this.streaming = false; return callbacks.done(result, current); };
      fixture.error = callbacks.error;
    }
    async interruptStreaming() { if (!this.streaming) return false; this.streaming = false; fixture.interrupted(); return true; }
    cancel() { this.streaming = false; }
    dispose() { this.cancel(); }
  },
}));
vi.mock("../src/components/PetOverlay", () => ({ PetOverlay: () => null, PetMenuPanel: () => null, petAnim: () => "", WHISPERS: [] }));

const target: RemoteTarget = { provider: "deepseek", model: "deepseek-flash" };
const OTHER_TARGET: RemoteTarget = { provider: "deepseek", model: "deepseek-v4-pro" };

function baseState(overrides: Partial<AppState> = {}): AppState {
  return {
    schedule: [], todo: [], txn: [], accounts: [],
    settings: { budget: 0, reduceTransparency: false, taskFile: "" },
    ...overrides,
  };
}

function makeProps(state: AppState = baseState()) {
  return { state, createRecord: vi.fn(), removeRecord: vi.fn(), runAgentAction: vi.fn(), undoAgentAction: vi.fn(), showToast: vi.fn() };
}

function scheduleState(): AppState {
  const today = todayStr();
  return baseState({
    schedule: [{ id: "s1", 标题: "SYNTHETIC_R01_SCHEDULE_SECRET", 日期: today, 开始时间: "10:00", 结束时间: "11:00", 全天: false, 地点: "", 备注: "", remind: false }],
  });
}

async function ready() {
  await waitFor(() => expect((screen.getByRole("button", { name: "发送", exact: true }) as HTMLButtonElement).disabled).toBe(false));
}

async function send(text: string) {
  await ready();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "发送", exact: true })); });
}

/** The search source is now a global setting: save it and let the mounted Agent views react. */
function chooseWebSource(source: "auto" | "public" | "hosted") {
  act(() => { saveWebSearchSource(source); });
}

async function finish(content: string, extras: Partial<ToolDoneResp> = {}) {
  await act(async () => {
    await fixture.done!({
      requestId: "request", content, tool_calls: [], usage: { token_in: 120, token_out: 30 }, ...extras,
    }, () => true);
  });
}

function stored(mode: "chat" | "work" = "work"): AgentSession | undefined {
  return [...fixture.sessions.values()].filter(s => s.mode === mode).sort((a, b) => b.updated - a.updated)[0];
}

function wire(index: number): Array<Record<string, unknown>> {
  return fixture.start.mock.calls[index][0] as Array<Record<string, unknown>>;
}

function strictReferenceFilter(permissions: AgentPermissions, t: RemoteTarget = target, memoryEnabled = true) {
  return (message: ChatMessage) => message.role === "user"
    ? isScopePermittedRemotely(message.permScope, permissions, t, memoryEnabled)
    : Array.isArray(message.permScope) && isScopePermittedRemotely(message.permScope, permissions, t, memoryEnabled);
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  HTMLElement.prototype.scrollTo = vi.fn();
  fixture.sessions.clear();
  vi.mocked(listSessionMemory).mockResolvedValue([]);
  fixture.start.mockClear();
  fixture.interrupted.mockClear();
  fixture.done = null;
  fixture.error = null;
  localStorage.clear();
  localStorage.setItem("wb_chat_channel", "api");
  localStorage.setItem("wb_chat_drawer_channel", "api");
  vi.mocked(invoke).mockImplementation(async (name) => {
    if (name === "has_api_key") return true;
    if (name === "deepseek_models") return FALLBACK_MODELS;
    if (name === "agent_file_store") return { id: "a".repeat(64) };
    if (name === "agent_artifact_save") return "D:\\Fixture\\out.md";
    if (name === "public_lookup") return { text: "PUBLIC-SEARCH-RESULT", provider: "DuckDuckGo", sources: [] };
    return null;
  });
});

afterEach(async () => {
  cleanup();
  await act(async () => {});
});

describe("复审：逐条撤权与本地快捷路径", () => {
  it("Work 仅公共检索读取链接不进入模型联网", async () => {
    chooseWebSource("public");
    render(<AgentView {...makeProps()} workOnly requireApi />);
    await send("读 https://example.com/ 然后整理风险清单");
    expect(invoke).toHaveBeenCalledWith("public_lookup", expect.objectContaining({mode:"read", query:"https://example.com/"}));
    expect(invoke).not.toHaveBeenCalledWith("deepseek_research", expect.anything());
    expect(fixture.start).not.toHaveBeenCalled();
  });

  it("保留未变更授权下的回复，撤销一条后不再重放派生历史，其他已授权记忆仍可用", async () => {
    const p = await saveAgentPermissions(updateCategoryPermission(defaultAgentPermissions(), "memory", { remote:true }, target));
    const rows = ["REVIEW_MEM_ABC","REVIEW_MEM_XYZ"].map((content,i) => ({
      id: "xm"+i, content, share_remote: 1, share_meta: JSON.stringify(createMemoryShareMeta(content,p,target)), created_at:1,
    }));
    vi.mocked(listSessionMemory).mockResolvedValue(rows);
    render(<AgentView {...makeProps()} workOnly requireApi />);
    await send("请概括我的偏好");
    expect(JSON.stringify(wire(0))).toContain(rows[0].content);
    await finish("我记得你的偏好是 REVIEW_MEM_ABC");
    await send("请展开一点");
    expect(JSON.stringify(wire(1))).toContain("我记得你的偏好是");
    expect(JSON.stringify(wire(1))).not.toContain("_memoryGrant");
    await finish("派生内容 REVIEW_MEM_ABC");
    vi.mocked(listSessionMemory).mockResolvedValue(rows.slice(1));
    await act(async () => { window.dispatchEvent(new CustomEvent("wb-agent-memory-changed",{ detail:"work" })); });
    await send("请介绍一下海洋");
    expect(JSON.stringify(wire(2))).toContain(rows[1].content);
    expect(JSON.stringify(wire(2))).not.toContain(rows[0].content);
  });

  it.each(["完成","删除"])("关闭本机待办权限后%s同名待办不读取备注或 ID", async verb => {
    await saveAgentPermissions(updateCategoryPermission(defaultAgentPermissions(),"todo",{local:false}));
    const state = baseState({todo:["1","2"].map(id => ({
      id:"private-id-"+id, 标题:"校对资料", 状态:"待办", 备注:"REVIEW_NOTE_"+id, 优先级:"中", 截止日期:"",
    })) as AppState["todo"]});
    render(<AgentView {...makeProps(state)} localOnly chatOnly/>);
    await send(verb+"待办 校对资料");
    expect(document.body.textContent).not.toContain("REVIEW_NOTE_");
    expect(document.body.textContent).not.toContain("private-id-");
    expect(document.body.textContent).toContain("本机权限已关闭");
  });
});

describe("第五轮 P0-1：撤权历史、计划产物与再次引用", () => {
  it("自动上下文派生回复记录真实类别；撤权后内容、推理、协议上下文与服务端工具调用全部省略", async () => {
    const allowed = updateCategoryPermission(defaultAgentPermissions(), "schedule", { remote: true }, target);
    await saveAgentPermissions(allowed);
    render(<AgentView {...makeProps(scheduleState())} workOnly requireApi />);
    await send("请概括今天最重要的事");
    expect(fixture.start).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(wire(0))).toContain("SYNTHETIC_R01_SCHEDULE_SECRET");

    await finish("今天最重要：SYNTHETIC_R01_SCHEDULE_SECRET。", {
      reasoning_content: "REASONING_R01_SECRET",
      protocol_context: { secret: "PROTOCOL_R01_SECRET" },
      server_tool_calls: [{ query: "HOSTED_R01_SECRET" }],
    });
    await waitFor(() => expect(stored()?.chat.at(-1)?.permScope).toContain("schedule"));
    expect(stored()?.history.at(-1)).toMatchObject({ role: "assistant", _permScope: expect.arrayContaining(["schedule"]) });

    await act(async () => { await saveAgentPermissions(revokeAllRemotePermissions(allowed)); });
    await send("仅回复你好");
    expect(fixture.start).toHaveBeenCalledTimes(2);
    const serialized = JSON.stringify(wire(1));
    for (const secret of ["SYNTHETIC_R01_SCHEDULE_SECRET", "REASONING_R01_SECRET", "PROTOCOL_R01_SECRET", "HOSTED_R01_SECRET"]) {
      expect(serialized).not.toContain(secret);
    }
    const blocked = wire(1).find(message => message.role === "assistant" && message.content === "[历史业务回复已按当前权限省略]");
    expect(blocked).toBeTruthy();
    expect(Object.keys(blocked!)).toEqual(["role", "content"]);
    expect(wire(1).some(message => message.role === "user" && message.content === "仅回复你好")).toBe(true);
  });

  it("普通 Chat 新回复即使未用到业务资料也显式写空 permScope，后续历史仍正常发送", async () => {
    render(<AgentView {...makeProps()} chatOnly requireApi />);
    await send("解释一下闭包");
    await finish("闭包是函数与其词法环境的组合。");
    await waitFor(() => expect(stored("chat")?.chat.at(-1)?.permScope).toEqual([]));
    expect(stored("chat")?.history.at(-1)).toMatchObject({ role: "assistant", _permScope: [] });

    await send("再举一个例子");
    expect(fixture.start).toHaveBeenCalledTimes(2);
    const second = JSON.stringify(wire(1));
    expect(second).toContain("闭包是函数与其词法环境的组合。");
    expect(second).not.toContain("历史业务回复已按当前权限省略");
  });

  it("旧无标签纯文本业务轮次（含“请概括今天最重要的事”与无关键词回复）一律保守省略，不依赖用户关键词", () => {
    const legacy = [
      { role: "user", content: "请概括今天最重要的事" },
      { role: "assistant", content: "今天最重要：SYNTHETIC_LEGACY_SECRET", reasoning_content: "LEGACY_REASONING",
        protocol_context: { secret: "LEGACY_PROTOCOL" }, server_tool_calls: [{ query: "LEGACY_HOSTED" }] },
      { role: "user", content: "仅回复你好" },
      { role: "assistant", content: "好的，你好。", _permScope: [] },
    ];
    const out = sanitizeHistoryForRemote(legacy, defaultAgentPermissions(), target, true);
    const serialized = JSON.stringify(out);
    for (const secret of ["SYNTHETIC_LEGACY_SECRET", "LEGACY_REASONING", "LEGACY_PROTOCOL", "LEGACY_HOSTED"]) {
      expect(serialized).not.toContain(secret);
    }
    expect(out[1]).toMatchObject({ role: "assistant", content: "[历史业务回复已按当前权限省略]" });
    expect(Object.keys(out[1])).toEqual(["role", "content"]);
    expect(out[2]).toMatchObject({ role: "user", content: "仅回复你好" });
    expect(out[3]).toMatchObject({ role: "assistant", content: "好的，你好。", _permScope: [] });

    // 没有任何业务关键词的旧回复同样不因“猜不出业务意图”而放行。
    const generic = [
      { role: "user", content: "帮我想想" },
      { role: "assistant", content: "SYNTHETIC_GENERIC_LEGACY_SECRET" },
    ];
    expect(JSON.stringify(sanitizeHistoryForRemote(generic, defaultAgentPermissions(), target, true))).not.toContain("SYNTHETIC_GENERIC_LEGACY_SECRET");

    // 旧工具链同样省略参数、推理与结果，并保留 id 以维持 protocol 配对。
    const legacyChain = [
      { role: "user", content: "查日程再查一次" },
      { role: "assistant", content: null, reasoning_content: "CHAIN_REASON", tool_calls: [{ id: "old-1", function: { name: "query_schedule", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "old-1", content: "CHAIN_RESULT_1" },
      { role: "assistant", content: null, tool_calls: [{ id: "old-2", function: { name: "query_schedule", arguments: '{"keyword":"CHAIN_ARG_SECRET"}' } }] },
      { role: "tool", tool_call_id: "old-2", content: "CHAIN_RESULT_2" },
      { role: "assistant", content: "CHAIN_FINAL_SECRET" },
    ];
    const sanitizedChain = JSON.stringify(sanitizeHistoryForRemote(legacyChain, defaultAgentPermissions(), target, true));
    for (const secret of ["CHAIN_REASON", "CHAIN_RESULT", "CHAIN_ARG_SECRET", "CHAIN_FINAL_SECRET"]) {
      expect(sanitizedChain).not.toContain(secret);
    }
    const chainOut = sanitizeHistoryForRemote(legacyChain, defaultAgentPermissions(), target, true);
    expect(chainOut.filter(m => m.role === "assistant" && Array.isArray(m.tool_calls)).flatMap(m => (m.tool_calls as Array<{ id: string }>).map(c => c.id)))
      .toEqual(chainOut.filter(m => m.role === "tool").map(m => m.tool_call_id));
  });

  it("连续工具轮次撤权后清除参数、推理、协议上下文与结果，并保持 tool_call/result 配对合法", async () => {
    const allowed = updateCategoryPermission(defaultAgentPermissions(), "schedule", { remote: true }, target);
    await saveAgentPermissions(allowed);
    render(<AgentView {...makeProps(scheduleState())} workOnly requireApi />);
    await send("先查今天的日程，再按日程标题查一次日程");
    await finish("", {
      tool_calls: [{ id: "call-1", function: { name: "query_schedule", arguments: "{}" } }],
      reasoning_content: "REASON_CHAIN_SECRET",
      protocol_context: { note: "PROTO_CHAIN_SECRET" },
    });
    expect(fixture.start).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(wire(1))).toContain("SYNTHETIC_R01_SCHEDULE_SECRET");

    await finish("", { tool_calls: [{ id: "call-2", function: { name: "query_schedule", arguments: JSON.stringify({ keyword: "SYNTHETIC_R01_SCHEDULE_SECRET" }) } }] });
    expect(fixture.start).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(wire(2))).toContain("SYNTHETIC_R01_SCHEDULE_SECRET");
    await finish("已完成日程查询。");
    await waitFor(() => expect(stored()?.chat.at(-1)?.content).toBe("已完成日程查询。"));

    await act(async () => { await saveAgentPermissions(revokeAllRemotePermissions(allowed)); });
    await send("仅回复你好");
    expect(fixture.start).toHaveBeenCalledTimes(4);
    const serialized = JSON.stringify(wire(3));
    for (const secret of ["SYNTHETIC_R01_SCHEDULE_SECRET", "REASON_CHAIN_SECRET", "PROTO_CHAIN_SECRET"]) {
      expect(serialized).not.toContain(secret);
    }
    const messages = wire(3) as Array<{
      role: string; content: unknown; reasoning_content?: string; protocol_context?: unknown;
      tool_calls?: Array<{ id: string; function: { arguments: string } }>; tool_call_id?: string;
    }>;
    const callMessages = messages.filter(m => m.role === "assistant" && Array.isArray(m.tool_calls));
    expect(callMessages).toHaveLength(2);
    for (const message of callMessages) {
      expect(message.content).toBeNull();
      expect(message.reasoning_content).toBe("");
      expect(message.protocol_context).toBeUndefined();
      for (const call of message.tool_calls!) expect(call.function.arguments).toBe("{}");
    }
    const callIds = callMessages.flatMap(m => m.tool_calls!.map(c => c.id));
    expect(callIds).toEqual(["call-1", "call-2"]);
    const toolMessages = messages.filter(m => m.role === "tool");
    expect(toolMessages.map(m => m.tool_call_id)).toEqual(callIds);
    expect(toolMessages.every(m => m.content === "[历史工具结果已按当前权限省略]")).toBe(true);
  });

  it("Work 计划与文本产物记录本轮类别；撤权并重开会话后历史与再次引用都不再携带原文", async () => {
    const allowed = updateCategoryPermission(defaultAgentPermissions(), "schedule", { remote: true }, target);
    await saveAgentPermissions(allowed);
    const view = render(<AgentView {...makeProps(scheduleState())} workOnly requireApi />);
    await send("制定计划并生成文件");
    await finish("", {
      tool_calls: [
        { id: "plan-call", function: { name: "update_work_plan", arguments: JSON.stringify({ steps: [{ title: "依据 SYNTHETIC_R01_SCHEDULE_SECRET 安排", status: "running" }] }) } },
        { id: "artifact-call", function: { name: "create_artifact", arguments: JSON.stringify({ name: "plan.md", format: "md", title: "计划", content: "计划正文 SYNTHETIC_R01_SCHEDULE_SECRET" }) } },
      ],
    });
    expect(fixture.start).toHaveBeenCalledTimes(2);
    await finish("计划与文件已生成。");
    await waitFor(() => expect(stored()?.artifacts[0]?.permScope).toContain("schedule"));
    expect(stored()?.plan[0]?.permScope).toContain("schedule");
    expect(stored()?.artifacts[0]?.content).toContain("SYNTHETIC_R01_SCHEDULE_SECRET");

    await act(async () => { await saveAgentPermissions(revokeAllRemotePermissions(allowed)); });
    view.unmount();
    render(<AgentView {...makeProps(scheduleState())} workOnly requireApi />);
    await send("仅回复你好");
    expect(fixture.start).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(wire(2))).not.toContain("SYNTHETIC_R01_SCHEDULE_SECRET");
    await finish("好的。");

    // 新会话里再次引用原 Work 会话：被撤权的计划/产物摘录不得出现。
    fireEvent.click(screen.getByRole("button", { name: "新会话", exact: true }));
    await ready();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "引用会话", exact: true }));
    fireEvent.click(await screen.findByRole("option", { name: /制定计划/ }));
    await send("总结这个会话");
    expect(fixture.start).toHaveBeenCalledTimes(4);
    await finish("总结完成。");
    const reused = JSON.stringify(wire(3));
    expect(reused).not.toContain("SYNTHETIC_R01_SCHEDULE_SECRET");
    expect(reused).not.toContain("依据 SYNTHETIC");

    // 同一源会话在仍获授权时，摘录应完整包含计划与产物文字（证明过滤依据是当前权限）。
    const source = [...fixture.sessions.values()].find(s => s.chat.some(m => m.content === "制定计划并生成文件"))!;
    const reference: SessionReference = { id: source.id, mode: source.mode, title: source.title, updated: source.updated };
    const [permitting] = await resolveSessionReferences([reference], "other-session", false, undefined, strictReferenceFilter(allowed));
    expect(permitting.text).toContain("SYNTHETIC_R01_SCHEDULE_SECRET");
    expect(permitting.text).toContain("任务计划");
    expect(permitting.scopes).toContain("schedule");
    const revoked = revokeAllRemotePermissions(allowed);
    const [filtered] = await resolveSessionReferences([reference], "other-session", false, undefined, strictReferenceFilter(revoked));
    expect(filtered.text).not.toContain("SYNTHETIC_R01_SCHEDULE_SECRET");
    expect(filtered.text).not.toContain("任务计划");
    expect(filtered.scopes).not.toContain("schedule");
  });

  it("旧无标签计划与文本产物不进入远程引用摘录，即使会话只有普通用户消息", async () => {
    const source: AgentSession = {
      ...newSession("work"), id: "legacy-work", title: "旧 Work",
      chat: [{ role: "user", content: "旧的普通请求" }],
      history: [],
      plan: [{ title: "LEGACY_PLAN_SECRET", status: "pending" }],
      artifacts: [{ id: "legacy-art", name: "旧.md", format: "md", title: "旧", content: "LEGACY_ARTIFACT_SECRET", bytes: 10 }],
    };
    fixture.sessions.set(source.id, source);
    const [result] = await resolveSessionReferences(
      [{ id: source.id, mode: source.mode, title: source.title, updated: source.updated }], "another", false, undefined,
      strictReferenceFilter(defaultAgentPermissions()),
    );
    expect(result.text).toContain("旧的普通请求");
    expect(result.text).not.toContain("LEGACY_PLAN_SECRET");
    expect(result.text).not.toContain("LEGACY_ARTIFACT_SECRET");
  });

  it("工作区/桌面等非个人类别也按当前远程开关过滤历史与计划/产物引用", async () => {
    const allOn = defaultAgentPermissions();
    const workspaceOff = updateCategoryPermission(allOn, "workspace", { remote: false });
    expect(isScopePermittedRemotely(["workspace"], workspaceOff, target)).toBe(false);
    expect(isScopePermittedRemotely(["desktop"], updateCategoryPermission(allOn, "desktop", { remote: false }), target)).toBe(false);
    expect(isScopePermittedRemotely(["workspace"], allOn, target)).toBe(true);
    const history = [
      { role: "user", content: "看看文件" },
      { role: "assistant", content: "WORKSPACE_SECRET_BODY", _permScope: ["workspace"] },
    ];
    expect(JSON.stringify(sanitizeHistoryForRemote(history, allOn, target, true))).toContain("WORKSPACE_SECRET_BODY");
    expect(JSON.stringify(sanitizeHistoryForRemote(history, workspaceOff, target, true))).not.toContain("WORKSPACE_SECRET_BODY");

    const source: AgentSession = {
      ...newSession("work"), id: "workspace-work", title: "工作区产物",
      chat: [{ role: "user", content: "普通请求" }],
      artifacts: [{ id: "ws-art", name: "结果.md", format: "md", title: "结果", content: "WORK_ARTIFACT_SECRET", bytes: 10, permScope: ["workspace"] }],
    };
    fixture.sessions.set(source.id, source);
    const reference: SessionReference = { id: source.id, mode: source.mode, title: source.title, updated: source.updated };
    const [blocked] = await resolveSessionReferences([reference], "other", false, undefined, strictReferenceFilter(workspaceOff));
    expect(blocked.text).not.toContain("WORK_ARTIFACT_SECRET");
    const [shown] = await resolveSessionReferences([reference], "other", false, undefined, strictReferenceFilter(allOn));
    expect(shown.text).toContain("WORK_ARTIFACT_SECRET");
    expect(shown.scopes).toContain("workspace");
  });

  it("撤权后中途 steering 继续本轮时会重新过滤临时引用上下文，不重发引用原文", async () => {
    const allowed = updateCategoryPermission(defaultAgentPermissions(), "schedule", { remote: true }, target);
    await saveAgentPermissions(allowed);
    render(<AgentPanel {...makeProps()} chatOnly surface="side" initialQuote={{
      id: "q-steer", sessionId: "main-steer", mode: "work", title: "主任务", role: "assistant",
      text: "QUOTED_SCHEDULE_SECRET", permScope: ["schedule"],
    }} />);
    await ready();
    await send("总结这段引用");
    expect(fixture.start).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(fixture.start.mock.calls[0][0])).toContain("QUOTED_SCHEDULE_SECRET");
    await act(async () => { await saveAgentPermissions(revokeAllRemotePermissions(allowed)); });
    fireEvent.change(screen.getByRole("textbox", { name: "消息" }), { target: { value: "换个角度再说说" } });
    fireEvent.click(screen.getByRole("button", { name: "插队发送" }));
    await waitFor(() => expect(fixture.start).toHaveBeenCalledTimes(2));
    const second = JSON.stringify(fixture.start.mock.calls[1][0]);
    expect(second).not.toContain("QUOTED_SCHEDULE_SECRET");
    expect(second).toContain("换个角度再说说");
    // The old enriched request now re-enters the wire as an omitted placeholder.
    expect(second).toContain("历史工作台业务请求内容已按当前权限省略");
  });
});

describe("第五轮 P0-1：引用 permScope 携带与核对", () => {
  it("AgentQuoteActions 生成的引用携带来源消息的 permScope（旧无标签助手引用不带该字段）", async () => {
    const add = vi.fn<(quote: MessageQuote) => void>();
    Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => ({ left: 10, top: 100, bottom: 120, right: 90, width: 80, height: 20 }) });
    const selectedText = "所选的引用文字";
    const session: AgentSession = {
      ...newSession("chat"), id: "quote-source", title: "引用来源",
      chat: [
        { role: "assistant", content: selectedText, permScope: ["schedule"] },
        { role: "assistant", content: "旧版无标签回复" },
      ],
    };
    function Harness() {
      const transcript = useRef<HTMLDivElement>(null);
      return <div><div ref={transcript}>
        <div className="chat-content" data-agent-message="0">{selectedText}</div>
        <div className="chat-content" data-agent-message="1">旧版无标签回复</div>
      </div><AgentQuoteActions transcript={transcript} session={session} disabled={false} add={add} /></div>;
    }
    render(<Harness />);
    const select = (text: string) => {
      const node = [...document.querySelectorAll(".chat-content")].find(el => el.textContent === text)!.firstChild!;
      const range = document.createRange();
      range.setStart(node, 0); range.setEnd(node, text.length);
      const selection = window.getSelection()!;
      selection.removeAllRanges(); selection.addRange(range);
      act(() => { document.dispatchEvent(new Event("selectionchange")); });
    };
    select(selectedText);
    fireEvent.click(await screen.findByRole("button", { name: "添加到对话" }));
    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0][0]).toMatchObject({ sessionId: "quote-source", role: "assistant", text: selectedText, permScope: ["schedule"] });

    act(() => { document.dispatchEvent(new Event("selectionchange")); });
    select("旧版无标签回复");
    fireEvent.click(await screen.findByRole("button", { name: "添加到对话" }));
    expect(add).toHaveBeenCalledTimes(2);
    expect(add.mock.calls[1][0].permScope).toBeUndefined();
  });

  it("撤权后的带 permScope 引用被拒绝；明确标记空类别的引用可发送；旧无标签助手引用被保守拒绝", async () => {
    const main: AgentSession = { ...newSession("work"), id: "main-quote", title: "主任务", chat: [{ role: "assistant", content: "SYNTHETIC_QUOTE_BODY" }] };
    fixture.sessions.set(main.id, main);
    const quote = (id: string, permScope?: MessageQuote["permScope"]): MessageQuote => ({
      id, sessionId: main.id, mode: main.mode, title: main.title, role: "assistant", text: "SYNTHETIC_QUOTE_BODY",
      ...(permScope === undefined ? {} : { permScope }),
    });

    // 1) 带已撤权 schedule 类别的引用：拒绝，不应发起请求。
    const view1 = render(<AgentPanel {...makeProps()} chatOnly surface="side" initialQuote={quote("bad-scope", ["schedule"])} />);
    await ready();
    await send("解释一下");
    expect(fixture.start).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("引用内容的授权已变化");
    expect(screen.getByText("1 条引用")).toBeTruthy();
    view1.unmount();

    // 2) 旧版无标签助手引用：来源无法确认，拒绝。
    cleanup();
    render(<AgentPanel {...makeProps()} chatOnly surface="side" initialQuote={quote("legacy-quote")} />);
    await ready();
    await send("解释一下");
    expect(fixture.start).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("未记录权限来源");
    cleanup();

    // 3) 显式空类别：允许，并实际带上引用文字。
    await saveAgentPermissions(updateCategoryPermission(defaultAgentPermissions(), "memory", { remote: false }, target));
    render(<AgentPanel {...makeProps()} chatOnly surface="side" initialQuote={quote("safe-quote", [])} />);
    await ready();
    await send("解释一下");
    expect(fixture.start).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(fixture.start.mock.calls[0][0])).toContain("SYNTHETIC_QUOTE_BODY");
  });

  it("编辑重跑时从源会话恢复的引用会与源消息当前 permScope 合并后复核，撤权后拒绝发送", async () => {
    const source: AgentSession = { ...newSession("work"), id: "quote-source-rerun", title: "旧回复来源",
      chat: [{ role: "assistant", content: "QUOTED_BODY", permScope: ["schedule"] }] };
    fixture.sessions.set(source.id, source);
    const current: AgentSession = {
      ...newSession("chat"), id: "quote-rerun-target", title: "含引用的会话",
      chat: [
        { id: "u-quote", role: "user", content: "解释一下", quotes: [{
          id: "saved-quote", sessionId: source.id, title: source.title, mode: source.mode, role: "assistant",
          permScope: ["schedule"], excerpt: { messageIndex: 0, start: 0, length: "QUOTED_BODY".length },
        }] },
        { role: "assistant", content: "原先的回答", permScope: [] },
      ],
      history: [
        { role: "system", content: "" }, { role: "system", content: "" },
        { role: "user", content: "解释一下", agentMessageId: "u-quote" },
        { role: "assistant", content: "原先的回答", _permScope: [] },
      ],
    };
    fixture.sessions.set(current.id, current);
    render(<AgentView {...makeProps()} chatOnly requireApi />);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "编辑消息" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "保存并重跑" })); });
    expect(fixture.start).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("引用内容的授权已变化");
    expect((screen.getByRole("textbox", { name: "编辑消息内容" }) as HTMLTextAreaElement).value).toBe("解释一下");
  });
});

describe("第五轮 P0-2：仅公共检索与最终发送约束", () => {
  async function clickSearch() {
    const button = screen.getByRole("button", { name: "智能搜索" });
    if (button.getAttribute("aria-pressed") !== "true") fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole("button", { name: "智能搜索" }).getAttribute("aria-pressed")).toBe("true"));
  }

  it("hosted 回退 public 且带引用时保留真实回退原因并零请求；移除引用后公共查询只发查询词", async () => {
    localStorage.setItem(AGENT_OPTIONS_KEY, JSON.stringify({ model: "deepseek-v4-pro", effort: "low" }));
    render(<AgentPanel {...makeProps()} chatOnly surface="side" initialQuote={{
      id: "q-r15", sessionId: "main-r15", mode: "work", title: "主任务", role: "assistant", text: "SYNTHETIC_QUOTE_R15", permScope: [],
    }} />);
    await ready();
    await clickSearch();
    chooseWebSource("hosted");
    await send("查找公开资料");
    expect(fixture.start).not.toHaveBeenCalled();
    const notice = screen.getByText(/当前模型不支持服务端联网/);
    expect(notice.textContent).toContain("当前模型不支持服务端联网");
    expect(notice.textContent).toContain("请移除附件、引用或简报");
    expect(screen.getByText("1 条引用")).toBeTruthy();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("查找公开资料");
    expect(vi.mocked(invoke).mock.calls.some(([name]) => ["chat_stream", "deepseek_research", "public_lookup"].includes(name as string))).toBe(false);

    // 移除引用并重新发送：命中公共回退，只把查询词发往 public_lookup。
    fireEvent.click(screen.getByRole("button", { name: /移除选区引用/ }));
    await send("查找公开资料");
    expect(fixture.start).not.toHaveBeenCalled();
    const lookupCall = vi.mocked(invoke).mock.calls.find(([name]) => name === "public_lookup");
    expect(lookupCall).toBeTruthy();
    expect(JSON.stringify(lookupCall![1])).toContain("查找公开资料");
    expect(JSON.stringify(lookupCall![1])).not.toContain("SYNTHETIC_QUOTE_R15");
    await waitFor(() => expect(document.querySelector(".agent-web-source-note")?.textContent).toContain("DuckDuckGo"));
    expect(document.querySelector(".agent-web-source-note")?.textContent).toContain("当前模型不支持服务端联网");
  });

  it("auto 回退 public（离线）带引用时保留当前离线原因并阻断；纯查询仍走仅查询词公共检索", async () => {
    const original = Object.getOwnPropertyDescriptor(Navigator.prototype, "onLine");
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    try {
      render(<AgentPanel {...makeProps()} chatOnly surface="side" initialQuote={{
        id: "q-offline", sessionId: "main-offline", mode: "work", title: "主任务", role: "assistant", text: "SYNTHETIC_OFFLINE_QUOTE", permScope: [],
      }} />);
      await ready();
      await clickSearch();
      await send("查找公开资料");
      expect(fixture.start).not.toHaveBeenCalled();
      const notice = screen.getByText(/当前离线/);
      expect(notice.textContent).toContain("当前离线");
      expect(notice.textContent).toContain("请移除附件、引用或简报");
      expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "public_lookup" || name === "chat_stream")).toBe(false);
      expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("查找公开资料");
    } finally {
      if (original) Object.defineProperty(window.navigator, "onLine", original);
    }

    // 新会话纯文本搜索：离线自动回退 public，只调用 public_lookup。
    cleanup();
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    try {
      const session = newSession("chat");
      fixture.sessions.set(session.id, session);
      render(<AgentView {...makeProps()} state={baseState()} chatOnly requireApi />);
      await ready();
      await clickSearch();
      await send("查找公开资料");
      expect(fixture.start).not.toHaveBeenCalled();
      await waitFor(() => expect(document.querySelector(".agent-web-source-note")?.textContent).toContain("DuckDuckGo"));
      expect(document.querySelector(".agent-web-source-note")?.textContent).toContain("当前离线");
      expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "public_lookup")).toBe(true);
    } finally {
      if (original) Object.defineProperty(window.navigator, "onLine", original);
    }
  });

  it("编辑重发（edit）带附件时在 hosted 回退 public 下被阻断，原消息与编辑草稿保持", async () => {
    localStorage.setItem(AGENT_OPTIONS_KEY, JSON.stringify({ model: "deepseek-v4-pro", effort: "low" }));
    const session: AgentSession = {
      ...newSession("chat"), id: "edit-r15", title: "编辑重发",
      chat: [
        { id: "u-edit", role: "user", content: "查找公开资料", webSearch: true,
          attachments: [{ name: "note.txt", kind: "text", size: 15, text: "ATTACH_R15_SECRET", mime: "text/plain" }] },
        { role: "assistant", content: "旧回答", permScope: [] },
      ],
      history: [
        { role: "system", content: "" }, { role: "system", content: "" },
        { role: "user", content: "查找公开资料\nATTACH_R15_SECRET", agentMessageId: "u-edit" },
        { role: "assistant", content: "旧回答", _permScope: [] },
      ],
    };
    fixture.sessions.set(session.id, session);
    render(<AgentView {...makeProps()} chatOnly requireApi />);
    await ready();
    await clickSearch();
    chooseWebSource("hosted");
    fireEvent.click(screen.getByRole("button", { name: "编辑消息" }));
    fireEvent.change(screen.getByRole("textbox", { name: "编辑消息内容" }), { target: { value: "查找最新的公开资料" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "保存并重跑" })); });
    expect(fixture.start).not.toHaveBeenCalled();
    const notice = screen.getByText(/当前模型不支持服务端联网/);
    expect(notice.textContent).toContain("请移除附件、引用或简报");
    expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "chat_stream" || name === "public_lookup" || name === "deepseek_research")).toBe(false);
    // The edit was refused before replacing the in-place transcript.
    expect(screen.getByText("旧回答", { selector: ".chat-content" })).toBeTruthy();
    // The unsent edit draft stays in the composer for the user to remove context or switch source.
    expect((screen.getByRole("textbox", { name: "编辑消息内容" }) as HTMLTextAreaElement).value).toBe("查找最新的公开资料");
    const current = fixture.sessions.get(session.id)!;
    expect(current.chat.map(row => row.content)).toEqual(["查找公开资料", "旧回答"]);
  });

  it("会话引用 + 智能搜索 + 仅公共：不调用 stream.start、不把引用内容送入任何模型请求", async () => {
    // A Work session is listable as a reference from the Chat view without becoming the current session.
    const source: AgentSession = { ...newSession("work"), id: "ref-r15-source", title: "引用来源会话", chat: [{ role: "user", content: "SYNTHETIC_REF_R15_SOURCE" }] };
    fixture.sessions.set(source.id, source);
    render(<AgentView {...makeProps()} chatOnly requireApi />);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "引用会话", exact: true }));
    fireEvent.click(await screen.findByRole("option", { name: /引用来源会话/ }));
    await clickSearch();
    chooseWebSource("public");
    await send("查找公开资料");
    expect(fixture.start).not.toHaveBeenCalled();
    const notice = screen.getByText(/请移除附件、引用或简报/);
    expect(notice.textContent).toContain("仅公共检索只发送查询词");
    expect(screen.getByRole("list", { name: "待发送的会话引用" })).toBeTruthy();
    expect(vi.mocked(invoke).mock.calls.some(([name]) => ["chat_stream", "deepseek_research", "public_lookup"].includes(name as string))).toBe(false);
  });

  it("本轮附件 + 智能搜索 + 仅公共同样被阻断，附件正文不会送入任何联网请求", async () => {
    const view = render(<AgentView {...makeProps()} chatOnly requireApi />);
    await ready();
    fireEvent.change(view.container.querySelector('input[type="file"]')!, {
      target: { files: [new File(["ATTACH_R15_SECRET_BODY"], "note.txt", { type: "text/plain" })] },
    });
    await screen.findByText("note.txt");
    await ready();
    await clickSearch();
    chooseWebSource("public");
    await send("总结这个附件");
    expect(fixture.start).not.toHaveBeenCalled();
    expect(screen.getByText(/请移除附件、引用或简报/).textContent).toContain("仅公共检索只发送查询词");
    expect(screen.getByText("note.txt")).toBeTruthy();
    expect(vi.mocked(invoke).mock.calls.some(([name]) => ["chat_stream", "deepseek_research", "public_lookup"].includes(name as string))).toBe(false);
  });

  it("简报追问 + 仅公共搜索同样被阻断，简报内容不会随模型联网外发", async () => {
    const state = scheduleState();
    const generated = generateBriefSnapshot(state, "2026-12-22", "morning", DEFAULT_BRIEF_PREFERENCES);
    const report: BriefReport = { id: "brief-r15", day: "2026-12-22", period: "morning", title: generated.title,
      content: generated.content + "\nBRIEF_R15_SECRET", source: "manual", related: generated.related, contentHash: generated.contentHash, createdAt: 1 };
    const allowed = updateCategoryPermission(defaultAgentPermissions(), "brief", { remote: true }, target);
    await saveAgentPermissions(allowed);
    render(<AgentView {...makeProps(state)} chatOnly requireApi pinnedBrief={report} />);
    await ready();
    await clickSearch();
    chooseWebSource("public");
    await send("这份简报有哪些重点");
    expect(fixture.start).not.toHaveBeenCalled();
    const notice = screen.getByText(/请移除附件、引用或简报/);
    expect(notice.textContent).toContain("仅公共检索只发送查询词");
    expect(vi.mocked(invoke).mock.calls.some(([name]) => ["chat_stream", "deepseek_research", "public_lookup"].includes(name as string))).toBe(false);
  });

  it("steering 不能绕过分源：auto 回退 public（离线）时暂停本轮并保留回退原因，不再调用 stream.start", async () => {
    const original = Object.getOwnPropertyDescriptor(Navigator.prototype, "onLine");
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    try {
      render(<AgentView {...makeProps()} chatOnly requireApi />);
      await ready();
      await send("先写一段普通说明");
      expect(fixture.start).toHaveBeenCalledTimes(1);
      const composer = screen.getByRole("textbox", { name: "消息" });
      fireEvent.change(composer, { target: { value: "联网搜索一下最新的公开资料" } });
      fireEvent.click(screen.getByRole("button", { name: "插队发送" }));
      await waitFor(() => expect(screen.getByText(/当前离线/)).toBeTruthy());
      expect(screen.getByText(/当前离线/).textContent).toContain("仅公共检索只发送查询词");
      expect(fixture.start).toHaveBeenCalledTimes(1);
      expect(vi.mocked(invoke).mock.calls.some(([name]) => ["chat_stream", "deepseek_research", "public_lookup"].includes(name as string))).toBe(false);
      expect(screen.getByRole("list", { name: "待发送消息" }).textContent).toContain("联网搜索一下最新的公开资料");
      expect((screen.getByRole("button", { name: "发送", exact: true }) as HTMLButtonElement).disabled).toBe(false);
    } finally {
      if (original) Object.defineProperty(window.navigator, "onLine", original);
    }
  });

  it("steering 不能绕过分源：显式仅公共来源下请求联网被暂停并提示", async () => {
    render(<AgentView {...makeProps()} chatOnly requireApi />);
    await ready();
    chooseWebSource("public");
    await send("先写一段普通说明");
    expect(fixture.start).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByRole("textbox", { name: "消息" }), { target: { value: "帮我联网搜索公开资料" } });
    fireEvent.click(screen.getByRole("button", { name: "插队发送" }));
    await waitFor(() => expect(screen.getByText(/仅公共检索只发送查询词/)).toBeTruthy());
    expect(fixture.start).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("list", { name: "待发送消息" }).textContent).toContain("帮我联网搜索公开资料");
    expect((screen.getByRole("button", { name: "发送", exact: true }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("显式「公共搜索」命令带引用时不会静默转向自动来源的模型联网", async () => {
    render(<AgentPanel {...makeProps()} chatOnly surface="side" initialQuote={{
      id: "q-explicit", sessionId: "main-explicit", mode: "work", title: "主任务", role: "assistant", text: "EXPLICIT_PUBLIC_QUOTE", permScope: [],
    }} />);
    await ready();
    await clickSearch();
    await send("公共搜索 寻找公开资料");
    expect(fixture.start).not.toHaveBeenCalled();
    const notice = screen.getByText(/请移除附件、引用或简报/);
    expect(notice.textContent).toContain("仅公共检索只发送查询词");
    expect(vi.mocked(invoke).mock.calls.some(([name]) => ["chat_stream", "deepseek_research", "public_lookup"].includes(name as string))).toBe(false);
  });

  it("steering 里的显式「公共搜索」命令不会转向模型联网", async () => {
    render(<AgentView {...makeProps()} chatOnly requireApi />);
    await ready();
    await send("先写一段普通说明");
    expect(fixture.start).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByRole("textbox", { name: "消息" }), { target: { value: "公共搜索 寻找公开资料" } });
    fireEvent.click(screen.getByRole("button", { name: "插队发送" }));
    await waitFor(() => expect(screen.getByText(/仅公共检索只发送查询词/)).toBeTruthy());
    expect(fixture.start).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("list", { name: "待发送消息" }).textContent).toContain("公共搜索 寻找公开资料");
  });

  it("hosted 路由仍允许引用 + 智能搜索（守卫不过度阻断）", async () => {
    render(<AgentPanel {...makeProps()} chatOnly surface="side" initialQuote={{
      id: "q-hosted", sessionId: "main-hosted", mode: "work", title: "主任务", role: "assistant", text: "HOSTED_QUOTE_BODY", permScope: [],
    }} />);
    await ready();
    await clickSearch();
    chooseWebSource("hosted");
    await send("查找公开资料");
    expect(fixture.start).toHaveBeenCalledTimes(1);
    expect(fixture.start.mock.calls[0][3]).toMatchObject({ mode: "search" });
    expect(JSON.stringify(fixture.start.mock.calls[0][0])).toContain("HOSTED_QUOTE_BODY");
  });
});

describe("P2-R03：授权数据版本字段边界", () => {
  const empty: AppState = baseState();

  it("日程与待办字段交换边界、账本字段与账户名边界、记忆/简报键都产生不同版本", () => {
    const schedule = (标题: string, 地点: string) => computeAuthorizedDataVersion({
      ...empty, schedule: [{ id: "s", 标题, 日期: "2026-12-22", 开始时间: "10:00", 结束时间: "11:00", 全天: false, 地点, 备注: "", remind: false }],
    }, ["schedule"], []);
    expect(schedule("甲:乙", "丙")).not.toBe(schedule("甲", "乙:丙"));
    expect(schedule("甲|乙", "丙")).not.toBe(schedule("甲", "乙|丙"));
    expect(schedule("含\"引号\"", "a,b")).not.toBe(schedule("含\"引号\",a", "b"));

    const todo = (标题: string, 备注: string) => computeAuthorizedDataVersion({
      ...empty, todo: [{ id: "t", 标题, 优先级: "P1", 截止日期: "2026-12-22", 状态: "待办", 备注, parent_id: "", focus: false }],
    }, ["todo"], []);
    expect(todo("甲:乙", "丙")).not.toBe(todo("甲", "乙:丙"));

    const finance = (备注: string, account: string) => computeAuthorizedDataVersion({
      ...empty,
      txn: [{ id: "f", 类型: "支出", 金额: 12.5, 分类: "餐饮", 账户: account, 日期: "2026-12-22", 备注 }],
      accounts: [{ id: "a", name: account, type: "现金", balance: 100, archived: false }],
      settings: { budget: 0, reduceTransparency: false, taskFile: "" },
    }, ["finance"], []);
    expect(finance("a:b", "现金")).not.toBe(finance("a", "b:现金"));

    const memories = (id: string, content: string) => computeAuthorizedDataVersion(empty, ["memory"], [{ id, content, share_remote: 1, share_meta: null }]);
    expect(memories("m:1", "内容")).not.toBe(memories("m", "1:内容"));

    expect(computeAuthorizedDataVersion(empty, ["schedule"], [], "brief:1")).not.toBe(computeAuthorizedDataVersion(empty, ["schedule"], [], "brief", "1"));
  });

  it("只修改未授权类别或预算外字段不影响版本，授权类别自身变化必须变更版本", () => {
    const base = scheduleState();
    const changedOther = { ...base, todo: [{ id: "t", 标题: "未授权待办", 优先级: "P1" as const, 截止日期: "2026-12-22", 状态: "待办" as const, 备注: "", parent_id: "", focus: false }] };
    expect(computeAuthorizedDataVersion(base, ["schedule"], [])).toBe(computeAuthorizedDataVersion(changedOther, ["schedule"], []));
    expect(computeAuthorizedDataVersion(base, ["schedule", "todo"], [])).not.toBe(computeAuthorizedDataVersion(changedOther, ["schedule", "todo"], []));
    const changedBudget = { ...base, settings: { ...base.settings, budget: 99 } };
    // Budget belongs to finance; changing it must not perturb a schedule-only fingerprint.
    expect(computeAuthorizedDataVersion(base, ["schedule"], [])).toBe(computeAuthorizedDataVersion(changedBudget, ["schedule"], []));
    expect(computeAuthorizedDataVersion(base, ["finance"], [])).not.toBe(computeAuthorizedDataVersion(changedBudget, ["finance"], []));
  });
});

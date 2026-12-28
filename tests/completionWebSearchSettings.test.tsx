import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { AgentView } from "../src/components/views/AgentView";
import { AgentPanel } from "../src/components/AgentPanel";
import { SettingsView } from "../src/components/views/SettingsView";
import { AGENT_OPTIONS_KEY, FALLBACK_MODELS } from "../src/lib/agentModels";
import { newSession, type AgentSession } from "../src/lib/agentConversation";
import type { ToolDoneResp } from "../src/lib/agentStream";
import type { AppState } from "../src/lib/types";
import {
  LEGACY_WEB_SEARCH_SESSION_SOURCE_PREFIX,
  loadPublicSearchEngine,
  loadWebSearchSource,
  savePublicSearchEngine,
  saveWebSearchSource,
  WEB_SEARCH_ENGINE_KEY,
  WEB_SEARCH_SETTINGS_CHANGED_EVENT,
  WEB_SEARCH_SOURCE_KEY,
} from "../src/lib/webSearchSettings";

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
  pendingJournalDeletes: vi.fn(async () => []),
  retryJournalDeletes: vi.fn(async () => ({ deletedAudioFiles: 0, failedAudioFiles: 0 })),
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
// The settings page chrome around the web-search card is unrelated to this file's behavior.
vi.mock("../src/components/Backgrounds", () => ({ BackgroundSettings: ({ children }: { children?: ReactNode }) => <>{children}</> }));
vi.mock("../src/components/LockScreen", () => ({ LockSettings: () => null }));
vi.mock("../src/components/AgentPermissionsSettings", () => ({ AgentPermissionsSettings: () => null }));
vi.mock("../src/components/music/MusicRhythmOptions", () => ({ MusicRhythmOptions: () => null }));

function baseState(): AppState {
  return {
    schedule: [], todo: [], txn: [], accounts: [],
    settings: { budget: 0, reduceTransparency: false, taskFile: "" },
  };
}

function makeAgentProps() {
  return { state: baseState(), createRecord: vi.fn(), removeRecord: vi.fn(), runAgentAction: vi.fn(), undoAgentAction: vi.fn(), showToast: vi.fn() };
}

function makeSettingsProps() {
  return {
    keepPlayerDock: true, onChangePlayerDock: vi.fn(), rhythmMode: "album" as const, onChangeRhythmMode: vi.fn(),
    state: baseState(), setBudget: vi.fn(), toggleReduce: vi.fn(), showToast: vi.fn(), importRecords: vi.fn(),
    clearData: vi.fn(), restoreBackup: vi.fn(), repairLegacyData: vi.fn(), darkMode: false, setDarkMode: vi.fn(),
  };
}

async function ready() {
  await waitFor(() => expect((screen.getByRole("button", { name: "发送", exact: true }) as HTMLButtonElement).disabled).toBe(false));
}

async function clickSearch() {
  const button = screen.getByRole("button", { name: "智能搜索" });
  if (button.getAttribute("aria-pressed") !== "true") fireEvent.click(button);
  await waitFor(() => expect(screen.getByRole("button", { name: "智能搜索" }).getAttribute("aria-pressed")).toBe("true"));
  return screen.getByRole("button", { name: "智能搜索" });
}

async function send(text: string) {
  await ready();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "发送", exact: true })); });
}

function assertNoLegacySourceControls() {
  expect(screen.queryByLabelText("搜索来源")).toBeNull();
  expect(screen.queryByLabelText("联网搜索设置")).toBeNull();
  expect(screen.queryByRole("button", { name: "联网搜索设置" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "搜索来源" })).toBeNull();
  expect(screen.queryByRole("option", { name: "来源：自动" })).toBeNull();
  expect(screen.queryByRole("option", { name: "来源：仅公共" })).toBeNull();
  expect(screen.queryByRole("option", { name: "来源：模型联网" })).toBeNull();
  expect(screen.queryByRole("dialog", { name: "联网搜索设置" })).toBeNull();
  expect(document.querySelector(".agent-web-source-select, .agent-web-settings-btn")).toBeNull();
  expect(screen.getByRole("button", { name: "智能搜索" })).toBeTruthy();
  expect(document.body.textContent).not.toContain("按会话保存");
  expect(document.body.textContent).not.toContain("当前会话来源");
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  HTMLElement.prototype.scrollTo = vi.fn();
  fixture.sessions.clear();
  fixture.start.mockClear();
  fixture.interrupted.mockClear();
  fixture.done = null;
  fixture.error = null;
  localStorage.clear();
  localStorage.setItem("wb_chat_channel", "api");
  localStorage.setItem("wb_chat_drawer_channel", "api");
  vi.mocked(invoke).mockImplementation(async (name, args) => {
    if (name === "has_api_key") return true;
    if (name === "deepseek_models") return FALLBACK_MODELS;
    if (name === "agent_file_store") return { id: "a".repeat(64) };
    if (name === "agent_artifact_save") return "D:\\Fixture\\out.md";
    if (name === "public_lookup") {
      const engine = (args as { engine?: string } | undefined)?.engine;
      return { text: "PUBLIC-SEARCH-RESULT", provider: engine === "bing" ? "Bing" : "DuckDuckGo", sources: [] };
    }
    return null;
  });
});

afterEach(async () => {
  cleanup();
  await act(async () => {});
});

describe("联网搜索全局设置", () => {
  it("默认来源为自动路由；旧按会话来源不再生效；保存来源与公共引擎会持久化并广播变更", () => {
    expect(loadWebSearchSource()).toBe("auto");
    expect(loadPublicSearchEngine()).toBe("auto");

    localStorage.setItem(LEGACY_WEB_SEARCH_SESSION_SOURCE_PREFIX + "legacy-session", "hosted");
    localStorage.setItem(LEGACY_WEB_SEARCH_SESSION_SOURCE_PREFIX + "another-session", "public");
    expect(loadWebSearchSource()).toBe("auto");

    const changed = vi.fn();
    window.addEventListener(WEB_SEARCH_SETTINGS_CHANGED_EVENT, changed);
    try {
      saveWebSearchSource("public");
      expect(loadWebSearchSource()).toBe("public");
      expect(localStorage.getItem(WEB_SEARCH_SOURCE_KEY)).toBe("public");
      expect(changed).toHaveBeenCalledTimes(1);

      savePublicSearchEngine("bing");
      expect(loadPublicSearchEngine()).toBe("bing");
      expect(localStorage.getItem(WEB_SEARCH_ENGINE_KEY)).toBe("bing");
    } finally {
      window.removeEventListener(WEB_SEARCH_SETTINGS_CHANGED_EVENT, changed);
    }

    localStorage.setItem(WEB_SEARCH_SOURCE_KEY, "unexpected-value");
    expect(loadWebSearchSource()).toBe("auto");
  });

  it("设置页修改来源与公共检索引擎后持久化，并同步已挂载的 Agent", async () => {
    const session = newSession("chat");
    fixture.sessions.set(session.id, session);
    render(<>
      <AgentView {...makeAgentProps()} chatOnly requireApi />
      <SettingsView {...makeSettingsProps()} />
    </>);
    await ready();

    const source = screen.getByLabelText("默认联网搜索来源") as HTMLSelectElement;
    const engine = screen.getByLabelText("公共检索引擎") as HTMLSelectElement;
    expect(source.value).toBe("auto");
    expect(engine.value).toBe("auto");
    expect([...source.options].map(option => option.textContent)).toEqual(["自动路由（默认）", "仅公共检索", "模型联网"]);
    expect([...engine.options].map(option => option.textContent)).toEqual(["自动", "DuckDuckGo", "Bing"]);
    expect(screen.getByText(/自动路由优先使用模型内置联网/)).toBeTruthy();
    expect(screen.getByText(/仅公共检索只发送本轮查询词/)).toBeTruthy();

    fireEvent.change(engine, { target: { value: "bing" } });
    fireEvent.change(source, { target: { value: "public" } });
    expect(localStorage.getItem(WEB_SEARCH_ENGINE_KEY)).toBe("bing");
    expect(localStorage.getItem(WEB_SEARCH_SOURCE_KEY)).toBe("public");
    expect(source.value).toBe("public");
    expect(engine.value).toBe("bing");

    // The already-mounted Agent reacts to the change event without remounting.
    const search = await clickSearch();
    expect(search.title).toContain("当前搜索来源：仅公共检索");
    await send("查找公开资料");
    expect(fixture.start).not.toHaveBeenCalled();
    const lookup = vi.mocked(invoke).mock.calls.find(([name]) => name === "public_lookup");
    expect(lookup).toBeTruthy();
    expect(lookup![1]).toMatchObject({ mode: "search", query: "查找公开资料", engine: "bing" });
    await waitFor(() => expect(document.querySelector(".agent-web-source-note")?.textContent).toContain("Bing"));
    expect(document.querySelector(".agent-web-source-note")?.textContent).not.toContain("DuckDuckGo");

    cleanup();
    render(<SettingsView {...makeSettingsProps()} />);
    expect((screen.getByLabelText("默认联网搜索来源") as HTMLSelectElement).value).toBe("public");
    expect((screen.getByLabelText("公共检索引擎") as HTMLSelectElement).value).toBe("bing");
  });

  it("公共检索引擎在每次 public_lookup 时读取最新全局值", async () => {
    saveWebSearchSource("public");
    render(<AgentView {...makeAgentProps()} chatOnly requireApi />);
    await ready();
    await clickSearch();
    // Simulate another window/tab changing the shared preference; lookup still reads the latest value.
    localStorage.setItem(WEB_SEARCH_ENGINE_KEY, "ddg");
    await send("查找公开资料");
    expect(fixture.start).not.toHaveBeenCalled();
    const lookup = vi.mocked(invoke).mock.calls.find(([name]) => name === "public_lookup");
    expect(lookup).toBeTruthy();
    expect(lookup![1]).toMatchObject({ mode: "search", query: "查找公开资料", engine: "ddg" });
  });

  it("主页面、侧边面板与抽屉都不再渲染旧来源控件，仍保留智能搜索", async () => {
    const main = render(<AgentView {...makeAgentProps()} chatOnly requireApi />);
    await ready();
    assertNoLegacySourceControls();
    main.unmount();

    const side = render(<AgentPanel {...makeAgentProps()} chatOnly surface="side" />);
    await ready();
    assertNoLegacySourceControls();
    side.unmount();

    const drawer = render(<aside className="agent-drawer"><AgentPanel {...makeAgentProps()} chatOnly /></aside>);
    await ready();
    assertNoLegacySourceControls();
    expect(drawer.container.querySelector(".agent-drawer .agent-composer-toolbar")).toBeTruthy();
    expect(drawer.container.querySelector(".agent-drawer .agent-smart-search")).toBeTruthy();
  });

  it("全局来源为模型联网时，不支持联网的模型回退公共检索并保留真实原因；带引用被阻断，移除引用后只发送查询词", async () => {
    localStorage.setItem(AGENT_OPTIONS_KEY, JSON.stringify({ model: "deepseek-v4-pro", effort: "low" }));
    saveWebSearchSource("hosted");
    render(<AgentPanel {...makeAgentProps()} chatOnly surface="side" initialQuote={{
      id: "q-ws", sessionId: "main-ws", mode: "work", title: "主任务", role: "assistant", text: "SYNTHETIC_QUOTE_WS", permScope: [],
    }} />);
    await ready();
    await clickSearch();
    await send("查找公开资料");
    expect(fixture.start).not.toHaveBeenCalled();
    const blocked = screen.getByText(/当前模型不支持服务端联网/);
    expect(blocked.textContent).toContain("请移除附件、引用或简报");
    expect(screen.getByText("1 条引用")).toBeTruthy();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("查找公开资料");
    expect(vi.mocked(invoke).mock.calls.some(([name]) => ["chat_stream", "deepseek_research", "public_lookup"].includes(name as string))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /移除选区引用/ }));
    await send("查找公开资料");
    expect(fixture.start).not.toHaveBeenCalled();
    const lookup = vi.mocked(invoke).mock.calls.find(([name]) => name === "public_lookup");
    expect(lookup).toBeTruthy();
    expect(JSON.stringify(lookup![1])).toContain("查找公开资料");
    expect(JSON.stringify(lookup![1])).not.toContain("SYNTHETIC_QUOTE_WS");
    await waitFor(() => expect(document.querySelector(".agent-web-source-note")?.textContent).toContain("当前模型不支持服务端联网"));
  });

  it("窄抽屉工具栏保持旧版单行对齐：智能搜索折叠为图标、模型与发送同一行，旧来源控件样式已清理", () => {
    const css = readFileSync(resolve(process.cwd(), "src", "styles", "agentLayout.css"), "utf8");
    expect(css).not.toContain(".agent-web-source-select");
    expect(css).not.toContain(".agent-web-settings-btn");
    // 抽屉保持单行（不换行），左侧固定三个图标后由 actions 占满余宽并右对齐。
    expect(css).toMatch(/\.agent-drawer \.agent-composer-toolbar\s*\{[^}]*flex-wrap:nowrap/);
    expect(css).toMatch(/\.agent-drawer \.agent-composer-actions\s*\{[^}]*flex:1 1 auto/);
    // 智能搜索在抽屉里与侧边面板一致只显示地球图标，不再用文字长时间占用单行宽度。
    expect(css).toMatch(/\.agent-drawer \.agent-smart-search\s*\{[^}]*width:30px/);
    expect(css).toMatch(/\.agent-drawer \.agent-smart-search > span\s*\{[^}]*display:none/);
    expect(css).not.toMatch(/(?:^|\n)\.agent-composer-toolbar\s*\{[^}]*flex-wrap:wrap/);
    expect(css).not.toMatch(/(?:^|\n)\.agent-composer-toolbar\s*\{[^}]*flex-wrap:nowrap/);
  });

  it("欢迎页快捷提问保持原尺寸，仅对话消息的四个操作按钮收小", () => {
    const css = readFileSync(resolve(process.cwd(), "src", "styles", "agentLayout.css"), "utf8");
    // 用户澄清「工作区范围不要动」：欢迎页 4 个快捷提问恢复原尺寸与间距。
    expect(css).toMatch(/\.agent-panel \.welcome-chips\s*\{[^}]*gap:8px;[^}]*margin-top:16px/);
    expect(css).toMatch(/\.agent-panel \.welcome-chip\s*\{[^}]*font-size:12px;[^}]*padding:8px 12px/);
    expect(css).toMatch(/\.agent-drawer \.welcome-chips\s*\{[^}]*gap:6px;[^}]*margin-top:10px/);
    expect(css).toMatch(/\.agent-drawer \.welcome-chip\s*\{[^}]*font-size:11px;[^}]*padding:8px 4px/);
    expect(css).not.toMatch(/\.agent-panel \.welcome-chip\s*\{[^}]*font-size:11px/);
    // 只收小消息气泡下的复制/编辑、复制/存为日记（及朗读）图标按钮。
    expect(css).toMatch(/\.chat-bubble\.user \.agent-message-actions \.icon-btn\s*\{[^}]*width:22px; height:22px; padding:3px; border-radius:6px/);
    expect(css).toMatch(/\.agent-reply-icon\s*\{[^}]*width:22px !important; height:22px !important; padding:3px !important; border-radius:6px !important/);
    // 图标字形与按钮同步缩小（复制/编辑/朗读/存为日记）。
    const agentView = readFileSync(resolve(process.cwd(), "src", "components", "views", "AgentView.tsx"), "utf8");
    expect(agentView).toContain('<Icon name="copy" size={14} />');
    expect(agentView).toContain('<Icon name="edit" size={14} />');
    expect(agentView).toContain('<Icon name="book" size={14} />');
    expect(css).toMatch(/\.chat-bubble\.user \.agent-message-actions \.icon-btn \.icon\s*\{[^}]*width:14px; height:14px/);
    expect(css).toMatch(/\.agent-reply-actions \.agent-reply-icon \.icon\s*\{[^}]*width:14px; height:14px/);
  });
});

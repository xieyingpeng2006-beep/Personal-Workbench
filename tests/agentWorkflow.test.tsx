import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { AgentView } from "../src/components/views/AgentView";
import { AgentPanel } from "../src/components/AgentPanel";
import { AGENT_OPTIONS_KEY, FALLBACK_MODELS, providerModels } from "../src/lib/agentModels";
import { newSession, editSession, persistSession, readSession, removeSessions, listSessions, saveSessionWorkspace, type AgentSession } from "../src/lib/agentConversation";
import type { ToolDoneResp } from "../src/lib/agentStream";
import { invoke } from "@tauri-apps/api/core";
const fixture = vi.hoisted(() => ({ sessions: new Map<string, AgentSession>(), failSave: false, failDelete: false, start: vi.fn(), done: null as null | ((r: ToolDoneResp, c: () => boolean) => Promise<void>), error: null as null | ((e: unknown) => void) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../src/lib/db", () => ({
  readAgentProfile: vi.fn().mockResolvedValue(null), writeAgentProfile: vi.fn().mockResolvedValue(undefined),
  loadAgentSessions: vi.fn(async () => [...fixture.sessions.values()].sort((a,b) => b.updated - a.updated)),
  loadAgentSession: vi.fn(async (id: string) => fixture.sessions.get(id)),
  saveAgentSession: vi.fn(async (s: AgentSession) => { if (fixture.failSave) throw Error("disk full"); fixture.sessions.set(s.id, structuredClone(s)); }),
  deleteAgentSessions: vi.fn(async (ids: string[]) => { if (fixture.failDelete) throw Error("delete failed"); ids.forEach(id => fixture.sessions.delete(id)); }),
  listAgentActions: vi.fn().mockResolvedValue([]), listMemory: vi.fn().mockResolvedValue([]),
  getUsageDashboard: vi.fn().mockResolvedValue({total:{},week:{},month:{},days:[]}),
}));
vi.mock("../src/lib/agentStream", () => ({ AgentStream: class {
  start(history: unknown, tools: unknown, callbacks: {done: typeof fixture.done; error: typeof fixture.error}, options: unknown, research?: unknown) { fixture.start(history,tools,options,...(research ? [research] : [])); fixture.done=callbacks.done; fixture.error=callbacks.error; }
  cancel() {} dispose() {}
} }));
vi.mock("../src/components/PetOverlay", () => ({ PetOverlay: () => null, PetMenuPanel: () => null, petAnim: () => "", WHISPERS: [] }));
const props = {state:{ schedule:[],todo:[],txn:[],accounts:[],settings:{budget:0,reduceTransparency:false,taskFile:""}},createRecord:vi.fn(),removeRecord:vi.fn(),runAgentAction:vi.fn(),undoAgentAction:vi.fn(),showToast:vi.fn()};
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  fixture.sessions.clear(); fixture.start.mockClear(); fixture.failSave=false; fixture.failDelete=false; localStorage.clear(); localStorage.setItem("wb_chat_channel","web"); localStorage.setItem("wb_chat_drawer_channel","web"); HTMLElement.prototype.scrollTo=vi.fn();
  vi.mocked(invoke).mockImplementation(async name => name === "has_api_key" ? true : name === "deepseek_models" ? FALLBACK_MODELS : name === "agent_workspace_pick" ? {id:"grant",path:"D:\\Fixture"} : name === "agent_file_store" ? {id:"a".repeat(64)} : name === "agent_artifact_save" ? "D:\\Fixture\\成果.md" : null);
});
afterEach(async () => { cleanup(); await act(async () => {}); });
async function ready() { await waitFor(() => expect((screen.getByRole("button",{name:"发送",exact:true}) as HTMLButtonElement).disabled).toBe(false)); }
async function send(q:string) { await ready(); fireEvent.change(screen.getByRole("textbox"),{target:{value:q}}); await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"发送",exact:true}));}); }
async function done(content:string, calls:ToolDoneResp["tool_calls"]=[]) { await act(async()=>{ await fixture.done!({requestId:"test",content,tool_calls:calls,usage:{token_in:120,token_out:30}},()=>true); }); }
it.each([false, true])("reads links by default and restores the Chat search toggle on remount (drawer=%s)", async chatOnly => {
  localStorage.setItem(chatOnly ? "wb_chat_drawer_channel" : "wb_chat_channel", "api");
  const view = render(<AgentPanel {...props} chatOnly={chatOnly} />);
  await ready();
  expect(screen.getByRole("button", { name: "智能搜索" }).getAttribute("aria-pressed")).toBe("false");
  await send("总结 https://example.com/");
  expect(fixture.start.mock.calls.at(-1)?.[1]).toEqual([]);
  expect(fixture.start.mock.calls.at(-1)?.[3]).toEqual({ mode: "read", title: true });
  const hosted = [{ index: 0, calls: [{ status: "completed", page: { url: "https://example.com/", title: "来源页面" }, signature: "fixture" }] }];
  await act(async () => fixture.done!({ requestId: "test", content: "网页总结", tool_calls: [], usage: null, server_tool_calls: hosted, title: "示例网页总结" }, () => true));
  expect(screen.getByRole("button", { name: "来源页面" })).toBeTruthy();
  expect([...fixture.sessions.values()].some(s => s.title === "示例网页总结")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "智能搜索" }));
  await send("再找一条相关资料");
  expect(fixture.start.mock.calls.at(-1)?.[3]).toEqual({ mode: "search", title: false });
  expect(fixture.start.mock.calls.at(-1)?.[0]).toEqual(expect.arrayContaining([expect.objectContaining({ server_tool_calls: hosted })]));
  await done("第二轮完成");
  view.unmount();
  render(<AgentPanel {...props} chatOnly={chatOnly} />);
  await ready();
  expect(screen.getByRole("button", { name: "智能搜索" }).getAttribute("aria-pressed")).toBe("true");
});

it("keeps Work research embedded and resumes the existing artifact tool pipeline", async () => {
  const previous = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command, args) => command === "deepseek_research"
    ? Promise.resolve({ content: "已核实的文字", annotations: [{ type: "url_citation", url_citation: { url: "https://example.com/", title: "参考来源" } }] })
    : previous(command, args));
  render(<AgentView {...props} workOnly />);
  expect(screen.queryByRole("button", { name: "智能搜索" })).toBeNull();
  await send("查公开资料后写报告");
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[1])).toContain("research_web");
  await done("", [{ id: "research", function: { name: "research_web", arguments: '{"mode":"search","query":"公开资料"}' } }]);
  expect(invoke).toHaveBeenCalledWith("deepseek_research", expect.objectContaining({ query: "公开资料" }));
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[0])).toContain("已核实的文字");
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[1])).toContain("create_artifact");
  await done("报告依据已准备");
  expect(screen.getByRole("button", { name: "参考来源" })).toBeTruthy();
});

it("reads public links before a Work turn while leaving private and explicitly excluded links alone", async () => {
  const previous = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command, args) => command === "deepseek_research"
    ? Promise.resolve({ content: "网页的原文数据" }) : previous(command, args));
  render(<AgentView {...props} workOnly />);
  await send("阅读 https://example.com/report，并制作报告");
  expect(invoke).toHaveBeenCalledWith("deepseek_research", expect.objectContaining({ mode: "read", query: expect.stringContaining("https://example.com/report") }));
  const context = fixture.start.mock.calls.at(-1)?.[0];
  expect(context.at(-1)).toEqual(expect.objectContaining({ role: "tool", content: expect.stringContaining("网页的原文数据") }));
  await done("已读取");
  const reads = vi.mocked(invoke).mock.calls.filter(([command]) => command === "deepseek_research").length;
  await send("不要打开 https://example.com/report，只整理路径 http://localhost:8080");
  expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === "deepseek_research")).toHaveLength(reads);
});

it("requires confirmation before changing a workbench preference in Chat", async () => {
  const change = vi.fn(async () => {});
  render(<AgentView {...props} desktop={{ change, settings: () => ({}), shortcut: vi.fn() }} />);
  await send("切换为深色");
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[1])).toContain("set_workbench_setting");
  await done("", [{ id: "setting", function: { name: "set_workbench_setting", arguments: '{"key":"theme","value":"dark"}' } }]);
  expect(change).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
  expect(change).toHaveBeenCalledExactlyOnceWith("theme", "dark");
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[0])).toContain("saved");
});
it("preserves prior context after failure, stop, unmount and reopening", async () => {
  const view=render(<AgentView {...props}/>); await send("项目名称是蓝鲸"); await done("记住了蓝鲸");
  await send("继续"); act(()=>fixture.error!("network error"));
  await send("项目叫什么"); expect(JSON.stringify(fixture.start.mock.calls.at(-1)![0])).toContain("项目名称是蓝鲸");
  fireEvent.click(screen.getByRole("button", { name: "停止生成" })); view.unmount();
  render(<AgentView {...props}/>); await ready(); expect(screen.getByText("记住了蓝鲸")).toBeTruthy();
  await send("再次确认"); expect(JSON.stringify(fixture.start.mock.calls.at(-1)![0])).toContain("项目名称是蓝鲸");
});
it("renders FLAC as audio and sends its filename and limitation with an empty prompt", async () => {
  const view=render(<AgentView {...props}/>); await ready();
  fireEvent.change(view.container.querySelector('input[type="file"]')!, {target:{files:[new File(["sample"],"test.flac")]}});
  await screen.findByText("test.flac"); await ready();
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"发送",exact:true}));});
  expect(screen.getByText("音频 · test.flac")).toBeTruthy(); expect(screen.queryByText("（图片）")).toBeNull();
  expect(JSON.stringify(fixture.start.mock.calls[0][0])).toContain("未转录");
});
it("Work runs plan and generation tools, persists artifacts and saves to selected workspace", async () => {
  render(<AgentView {...props}/>); await ready();
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"Work",exact:true}));});
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"选择工作区"}));});
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"选择文件夹…"}));});
  await send("创建项目方案");
  expect(JSON.stringify(fixture.start.mock.calls[0][1])).toContain("create_artifact");
  await done("",[{id:"plan",function:{name:"update_work_plan",arguments:JSON.stringify({steps:[{title:"制作方案",status:"running"}]})}},{id:"file",function:{name:"create_artifact",arguments:JSON.stringify({name:"成果.md",format:"md",title:"项目方案",content:"# 项目\n具体方案"})}}]);
  expect(screen.getByText("成果.md",{selector:".agent-artifact strong"})).toBeTruthy(); expect(invoke).toHaveBeenCalledWith("agent_artifact_save", expect.objectContaining({workspaceId:"grant",name:"成果.md"}));
  await done("方案已生成");
  const stored=[...fixture.sessions.values()].find(s=>s.mode==="work")!; expect(stored.artifacts[0].content).toContain("具体方案"); expect(stored.artifacts[0].path).toContain("Fixture");
  fireEvent.click(screen.getByLabelText("上下文使用情况")); expect(screen.getByText(/上次接口实测：输入 120/)).toBeTruthy();
});
it("drawer only offers Chat and excludes Work sessions and tools", async () => {
  fixture.sessions.set("work",{id:"work",mode:"work",title:"Work任务",updated:Date.now(),chat:[],history:[],plan:[],artifacts:[]});
  render(<AgentView {...props} chatOnly/>); await ready();
  expect(screen.queryByRole("button",{name:"Work",exact:true})).toBeNull(); expect(screen.queryByText(/Work任务/)).toBeNull(); expect(screen.queryByText("选择工作区")).toBeNull();
  await send("问一个问题"); expect(JSON.stringify(fixture.start.mock.calls[0][1])).not.toContain("create_artifact");
});
it("failed session save is visible and does not start a provider request", async () => {
  render(<AgentView {...props}/>); await ready(); fixture.failSave=true;
  await send("保留这段文字"); expect(fixture.start).not.toHaveBeenCalled(); expect(screen.getByRole("alert").textContent).toContain("disk full"); expect(screen.getByText("保留这段文字",{selector:".chat-content"})).toBeTruthy();
  fixture.failSave=false; await act(async()=>{fireEvent.click(screen.getByText("重试保存/读取"));}); expect(screen.queryByRole("alert")).toBeNull();
});
it("local helper never reads the API key or calls paid chat even with a configured provider", async () => {
  vi.mocked(invoke).mockClear();
  render(<AgentView {...props} localOnly chatOnly/>); await ready();
  await send("今天安排"); await screen.findByText("今天暂无日程。");
  expect(fixture.start).not.toHaveBeenCalled();
  expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "has_api_key" || name === "deepseek_models" || name === "chat_stream")).toBe(false);
  expect(screen.queryByLabelText("Agent 模型")).toBeNull();
});
it("switches official/API Chat, protects active turns, preserves drafts and restores the chosen channel", async () => {
  const view=render(<AgentPanel {...props}/>);
  expect(screen.getByRole("button",{name:"官网版",exact:true}).getAttribute("aria-pressed")).toBe("true");
  expect(fixture.start).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"自定义版 · API",exact:true}));
  await send("自定义聊天测试");
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)![1])).not.toContain("create_artifact");
  expect((screen.getByRole("button",{name:"官网版",exact:true}) as HTMLButtonElement).disabled).toBe(true);
  await done("自定义回答");
  fireEvent.change(screen.getByRole("textbox"),{target:{value:"保留草稿"}});
  fireEvent.change(view.container.querySelector('input[type="file"]')!,{target:{files:[new File(["notes"],"draft.txt")]}});
  await screen.findByText("draft.txt"); await ready();
  fireEvent.click(screen.getByRole("button",{name:"官网版",exact:true}));
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"本地助手",exact:true})); await ready();
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"新会话",exact:true}));});
  await send("今天安排"); await screen.findByText("今天暂无日程。");
  fireEvent.click(screen.getByRole("button",{name:"自定义版 · API",exact:true}));
  await ready();
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("保留草稿");
  expect(screen.getByText("draft.txt")).toBeTruthy(); expect(screen.getByText("自定义回答")).toBeTruthy();
  expect(screen.queryByText("今天暂无日程。")).toBeNull();
  expect(localStorage.getItem("wb_chat_channel")).toBe("api");
  view.unmount(); render(<AgentPanel {...props}/>); await ready();
  expect(screen.getByRole("button",{name:"自定义版 · API",exact:true}).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("textbox")).toBeTruthy();
});
it("drawer offers both Chat channels with its own preference, never Work", async () => {
  localStorage.setItem("wb_chat_channel","api");
  render(<AgentPanel {...props} chatOnly/>);
  expect(screen.getByRole("button",{name:"官网版",exact:true}).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button",{name:"自定义版 · API",exact:true})); await ready();
  expect(screen.queryByRole("button",{name:"Work",exact:true})).toBeNull();
  expect(localStorage.getItem("wb_chat_drawer_channel")).toBe("api");
});
it("custom Chat with no key does not silently execute local rules or erase the draft", async () => {
  vi.mocked(invoke).mockResolvedValue(false);
  render(<AgentView {...props} chatOnly requireApi/>); await ready();
  await send("建待办 不应执行");
  expect(fixture.start).not.toHaveBeenCalled();
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("建待办 不应执行");
  expect(screen.getByText(/请在设置中配置所选服务商的 API Key/)).toBeTruthy();
});
it("switching to an unconfigured provider keeps the draft and ignores a stale key result", async () => {
  let finishKimi!: (value:boolean)=>void;
  vi.mocked(invoke).mockImplementation(async (name,args) => {
    const provider=(args as {provider?:string}|undefined)?.provider;
    if(name === "has_api_key") return provider === "kimi" ? new Promise<boolean>(resolve=>{finishKimi=resolve;}) : !provider;
    return name === "deepseek_models" ? FALLBACK_MODELS : null;
  });
  render(<AgentView {...props} chatOnly requireApi/>); await ready();
  fireEvent.change(screen.getByRole("textbox"),{target:{value:"保留草稿"}});
  fireEvent.click(screen.getByRole("button",{name:"模型与思考强度"}));
  fireEvent.click(screen.getByRole("button",{name:"选择模型",exact:true}));
  fireEvent.change(screen.getByLabelText("API 服务商"),{target:{value:"kimi"}});
  fireEvent.change(screen.getByLabelText("API 服务商"),{target:{value:"qwen"}});
  await act(async()=>{finishKimi(true);});
  fireEvent.keyDown(document,{key:"Escape"}); fireEvent.keyDown(document,{key:"Escape"});
  await act(async()=>fireEvent.click(screen.getByRole("button",{name:"发送",exact:true})));
  expect(fixture.start).not.toHaveBeenCalled();
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("保留草稿");
  expect(screen.getByText(/请在设置中配置所选服务商/)).toBeTruthy();
});
it.each([["codex", "chat", "gpt-6.1-sol", "low"], ["grok", "work", "grok-4.7", "low"], ["grok", "chat", "grok-4.7", "none"]] as const)("uses %s CLI in %s and preserves the draft while signed out", async (provider, mode, model, effort) => {
  localStorage.setItem(AGENT_OPTIONS_KEY, JSON.stringify({ provider, model: "cli-default", effort: "none" }));
  let signedIn = false;
  vi.mocked(invoke).mockImplementation(async name => name === "has_api_key" ? signedIn : name === "deepseek_models" ? (effort === "none" ? [{ id: model, cli_route: "cursor" }] : providerModels(provider)) : null);
  render(<AgentView {...props} />);
  if (mode === "work") fireEvent.click(screen.getByRole("button", { name: "Work", exact: true }));
  await screen.findByText("请先在用量中心的凭据管理中登录所选 CLI");
  await send("解释这段文字");
  expect(fixture.start).not.toHaveBeenCalled();
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("解释这段文字");
  signedIn = true;
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await screen.findByText("CLI 已连接");
  await send("解释这段文字");
  expect(fixture.start).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ role: "user", content: "解释这段文字" })]), [], expect.objectContaining({ provider, model, effort }));
  expect(JSON.stringify(fixture.start.mock.calls[0][0])).not.toContain("当前状态快照");
  await done("CLI 回答");
  expect(screen.getByText("CLI 回答")).toBeTruthy();
});
it("serializes rename and pin against stale autosaves and prevents deleted session resurrection", async () => {
  const value=newSession("chat"); await persistSession(value);
  await editSession(value.id,{pinned:true});
  await persistSession({...value,title:"首条消息"});
  expect((await readSession(value.id)).title).toBe("首条消息");
  const rename=editSession(value.id,{title:"手动名称"});
  const autosave=persistSession({...value,title:"旧标题",chat:[{role:"user",content:"后续消息"}]});
  await Promise.all([rename,autosave]);
  expect(await readSession(value.id)).toMatchObject({title:"手动名称",titleLocked:true,pinned:true,chat:[{role:"user",content:"后续消息"}]});
  const removal=removeSessions([value.id]);
  const stale=persistSession(value);
  await removal; await expect(stale).rejects.toThrow("已删除");
  expect(fixture.sessions.has(value.id)).toBe(false);
  expect((await listSessions()).some(s=>s.id===value.id)).toBe(false);
});
it("retains records on failed delete, rename and workspace change", async () => {
  const value=newSession("work"); await persistSession(value);
  fixture.failDelete=true;
  await expect(removeSessions([value.id])).rejects.toThrow("delete failed");
  expect(await readSession(value.id)).toEqual(value);
  fixture.failSave=true;
  await expect(editSession(value.id,{title:"失败名称"})).rejects.toThrow("disk full");
  await expect(saveSessionWorkspace(value.id,{id:"new",path:"D:\\Other"})).rejects.toThrow("disk full");
  expect(await readSession(value.id)).toEqual(value);
  fixture.failSave=false; fixture.failDelete=false;
});
it("renames, pins, searches and deletes the active history while retaining an unsent draft", async () => {
  await persistSession({...newSession("chat"), chat:[{role:"user",content:"已有内容"}]});
  render(<AgentView {...props}/>); await ready();
  fireEvent.change(screen.getByRole("textbox"),{target:{value:"草稿保留"}});
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"历史会话"}));});
  fireEvent.click(screen.getByRole("button",{name:"会话操作 新会话"}));
  fireEvent.click(screen.getByRole("button",{name:"重命名",exact:true}));
  fireEvent.change(screen.getByLabelText("会话名称"),{target:{value:"研究记录"}});
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"保存名称"}));});
  fireEvent.click(screen.getByRole("button",{name:"会话操作 研究记录"}));
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"置顶",exact:true}));});
  expect(screen.getByRole("region",{name:"置顶"})).toBeTruthy();
  fireEvent.change(screen.getByLabelText("搜索会话"),{target:{value:"无匹配"}});
  expect(screen.getByText("没有匹配的会话")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("搜索会话"),{target:{value:"研究"}});
  fireEvent.click(screen.getByRole("button",{name:"会话操作 研究记录"}));
  fireEvent.click(screen.getByRole("button",{name:"删除",exact:true}));
  fixture.failDelete=true;
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"确认删除"}));});
  expect(screen.getByRole("alert").textContent).toContain("delete failed");
  expect([...fixture.sessions.values()].some(s=>s.title==="研究记录")).toBe(true);
  fixture.failDelete=false;
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"确认删除"}));});
  expect([...fixture.sessions.values()].some(s=>s.title==="研究记录")).toBe(false);
  fireEvent.click(screen.getByRole("button",{name:"关闭会话记录"}));
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("草稿保留");
});
it("keeps a manually named empty conversation when its first message is sent", async () => {
  const value=newSession("chat"); await persistSession(value); await editSession(value.id,{title:"固定名称"});
  render(<AgentView {...props}/>); await send("第一条内容"); await done("回复");
  expect(fixture.sessions.get(value.id)?.title).toBe("固定名称");
});
it("selects recent workspaces, disconnects and retains the prior selection on save failure", async () => {
  render(<AgentView {...props} workOnly/>); await ready();
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"选择工作区"}));});
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"选择文件夹…"}));});
  expect(screen.getByText("Fixture")).toBeTruthy();
  expect(localStorage.getItem("wb_agent_recent_workspaces")).toContain("Fixture");
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"选择工作区"}));});
  fixture.failSave=true;
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"不在工作区中工作"}));});
  expect(screen.getByRole("alert").textContent).toContain("工作区未更改");
  expect([...fixture.sessions.values()].find(s=>s.mode==="work")?.workspace?.id).toBe("grant");
  fixture.failSave=false;
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"不在工作区中工作"}));});
  expect([...fixture.sessions.values()].find(s=>s.mode==="work")?.workspace).toBeUndefined();
});
it.each([false,true])("reuses blank sessions without saving duplicates (work=%s), retaining drafts and attachments", async work => {
  render(<AgentView {...props} workOnly={work}/>); await ready();
  expect(fixture.sessions.size).toBe(0);
  fireEvent.change(screen.getByRole("textbox"),{target:{value:"未发送草稿"}});
  fireEvent.change(document.querySelector('input[type="file"]')!,{target:{files:[new File(["notes"],"draft.txt")]}});
  await screen.findByText("draft.txt"); await ready();
  await act(async()=>{ const button=screen.getByRole("button",{name:"新会话",exact:true}); fireEvent.click(button); fireEvent.click(button); });
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("未发送草稿");
  expect(screen.getByText("draft.txt")).toBeTruthy(); expect(fixture.sessions.size).toBe(0);
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"历史会话"}));});
  expect(screen.queryByRole("button",{name:"会话操作 新会话"})).toBeNull();
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"开启新会话"}));});
  expect(fixture.sessions.size).toBe(0);
  await send("实际消息"); await done("回复"); expect(fixture.sessions.size).toBe(1);
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"新会话",exact:true}));fireEvent.click(screen.getByRole("button",{name:"新会话",exact:true}));});
  await ready(); expect(fixture.sessions.size).toBe(1);
});
it("keeps an unsaved new Chat and its draft when returning from the official channel", async()=>{
  render(<AgentPanel {...props}/>);
  fireEvent.click(screen.getByRole("button",{name:"自定义版 · API"})); await send("已有记录"); await done("旧回答");
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"新会话",exact:true}));}); await ready();
  fireEvent.change(screen.getByRole("textbox"),{target:{value:"新草稿"}});
  fireEvent.click(screen.getByRole("button",{name:"官网版",exact:true}));
  fireEvent.click(screen.getByRole("button",{name:"自定义版 · API"})); await ready();
  expect(screen.queryByText("旧回答")).toBeNull();
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("新草稿"); expect(fixture.sessions.size).toBe(1);
});
it("deduplicates Windows workspace paths and does not reconnect the current folder", async()=>{
  localStorage.setItem("wb_agent_recent_workspaces",JSON.stringify(["D:\\Fixture", "d:/fixture/", "D:\\Fixture\\"]));
  render(<AgentView {...props} workOnly/>); await ready();
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"选择工作区"}));});
  expect(document.querySelectorAll('button.agent-workspace-choice')).toHaveLength(1);
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"选择文件夹…"}));});
  const picks=vi.mocked(invoke).mock.calls.filter(([name])=>name==="agent_workspace_pick").length;
  const before=JSON.stringify([...fixture.sessions.values()]);
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"选择工作区"}));});
  await act(async()=>{fireEvent.click(document.querySelector('button.agent-workspace-choice')!);});
  expect(vi.mocked(invoke).mock.calls.filter(([name])=>name==="agent_workspace_pick")).toHaveLength(picks);
  expect(JSON.stringify([...fixture.sessions.values()])).toBe(before);
});
it("archives, restores and deletes the workspace record without deleting the Work session", async () => {
  const click = async (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name, exact: true })); });
  render(<AgentView {...props} workOnly/>); await ready();
  await click("选择工作区"); await click("选择文件夹…");
  const work = [...fixture.sessions.values()].find(s => s.mode === "work")!;
  await click("选择工作区"); await click("管理工作区 Fixture"); await click("归档工作区"); await click("确认归档");
  expect(invoke).toHaveBeenCalledWith("agent_workspace_revoke", { workspaceId: "grant" });
  expect(fixture.sessions.get(work.id)?.workspace).toBeUndefined();
  expect(screen.getByText("暂无最近工作区")).toBeTruthy();
  await click("已归档");
  expect(screen.getByText("Fixture")).toBeTruthy();
  await click("管理工作区 Fixture"); await click("恢复工作区");
  expect(screen.getByText("暂无已归档工作区")).toBeTruthy();
  expect(screen.getByRole("button", { name: "工作区权限：未连接" })).toHaveProperty("disabled", true);
  await click("最近"); await click("管理工作区 Fixture"); await click("删除工作区"); await click("确认删除");
  expect(localStorage.getItem("wb_agent_recent_workspaces")).toBe("[]");
  expect(fixture.sessions.has(work.id)).toBe(true);
});
it("applies a workspace mode only after backend approval and keeps a denied save in the artifact card", async () => {
  const click = async (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "agent_workspace_permission") return (args as {permission: string}).permission === "ask";
    if (command === "agent_artifact_save") return null;
    return base(command, args);
  });
  render(<AgentView {...props} workOnly/>); await ready();
  await click("选择工作区"); await click("选择文件夹…");
  await click("工作区权限：帮我批准"); await click(/^工作区内自动/);
  expect(screen.getByRole("button", { name: "工作区权限：帮我批准" })).toBeTruthy();
  await click(/^请求批准/);
  expect(invoke).toHaveBeenCalledWith("agent_workspace_permission", { workspaceId: "grant", permission: "ask" });
  expect(screen.getByRole("button", { name: "工作区权限：请求批准" })).toBeTruthy();
  await send("生成成果");
  await done("", [{ id: "save", function: { name: "create_artifact", arguments: JSON.stringify({name:"成果.md",format:"md",title:"方案",content:"# 正文"}) } }]);
  expect(screen.getByText("成果.md", { selector: ".agent-artifact strong" })).toBeTruthy();
  expect([...fixture.sessions.values()].find(s => s.mode === "work")?.artifacts[0]).toMatchObject({ name: "成果.md" });
  expect([...fixture.sessions.values()].find(s => s.mode === "work")?.artifacts[0].path).toBeUndefined();
});
it("waits for app initialization before loading sessions and then preserves a real read error", async()=>{
  const {loadAgentSessions}=await import("../src/lib/db");
  vi.mocked(loadAgentSessions).mockClear();
  const view=render(<AgentView {...props} initializing/>);
  await act(async()=>{});
  expect(loadAgentSessions).not.toHaveBeenCalled();
  expect(screen.queryByRole("alert")).toBeNull();
  expect((screen.getByRole("button",{name:"新会话",exact:true}) as HTMLButtonElement).disabled).toBe(true);
  view.rerender(<AgentView {...props} initializing={false}/>);await ready();
  expect(loadAgentSessions).toHaveBeenCalledTimes(1);
  view.unmount();
  vi.mocked(loadAgentSessions).mockRejectedValueOnce(Error("database unavailable"));
  render(<AgentView {...props} initializing={false}/>);
  await waitFor(()=>expect(screen.getByRole("alert").textContent).toContain("database unavailable"));
  expect(screen.getByRole("button",{name:"重试保存/读取"})).toBeTruthy();
});

it("keeps model selection visible on default API Chat, Work return, and panel remount", async () => {
  localStorage.removeItem("wb_chat_channel");
  const view=render(<AgentPanel {...props}/>); await ready();
  expect(screen.getByRole("button",{name:"模型与思考强度"})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Work",exact:true})); await ready();
  fireEvent.click(screen.getByRole("button",{name:"Chat",exact:true})); await ready();
  expect(screen.getByRole("button",{name:"模型与思考强度"})).toBeTruthy();
  view.unmount(); render(<AgentPanel {...props}/>); await ready();
  expect(screen.getByRole("button",{name:"模型与思考强度"})).toBeTruthy();
});
it("injects saved personality and runtime model information and excludes disabled memory tools", async () => {
  const db=await import("../src/lib/db");
  vi.mocked(db.readAgentProfile).mockResolvedValueOnce(JSON.stringify({name:"小蓝",avatar:"",instructions:"先结论",memoryEnabled:false}));
  vi.mocked(db.listMemory).mockResolvedValueOnce([{id:"m1",content:"不应注入的记忆",created_at:1}]);
  render(<AgentView {...props}/>); await send("详细介绍你现在的模型");
  const [history,tools]=fixture.start.mock.calls.at(-1)!;
  expect(JSON.stringify(history)).toContain("deepseek-flash"); expect(JSON.stringify(history)).toContain("小蓝");
  expect(JSON.stringify(history)).toContain("先结论"); expect(JSON.stringify(history)).not.toContain("不应注入的记忆");
  expect(JSON.stringify(tools)).not.toContain("save_memory"); expect(JSON.stringify(tools)).not.toContain("search_memory");
});

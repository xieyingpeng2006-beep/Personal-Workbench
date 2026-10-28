import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { AgentView } from "../src/components/views/AgentView";
import { AgentPanel } from "../src/components/AgentPanel";
import { FALLBACK_MODELS } from "../src/lib/agentModels";
import type { AgentSession } from "../src/lib/agentConversation";
import type { ToolDoneResp } from "../src/lib/agentStream";
import { invoke } from "@tauri-apps/api/core";
const fixture = vi.hoisted(() => ({ sessions: new Map<string, AgentSession>(), failSave: false, start: vi.fn(), done: null as null | ((r: ToolDoneResp, c: () => boolean) => Promise<void>), error: null as null | ((e: unknown) => void) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../src/lib/db", () => ({
  loadAgentSessions: vi.fn(async () => [...fixture.sessions.values()].sort((a,b) => b.updated - a.updated)),
  loadAgentSession: vi.fn(async (id: string) => fixture.sessions.get(id)),
  saveAgentSession: vi.fn(async (s: AgentSession) => { if (fixture.failSave) throw Error("disk full"); fixture.sessions.set(s.id, structuredClone(s)); }),
  listAgentActions: vi.fn().mockResolvedValue([]), listMemory: vi.fn().mockResolvedValue([]),
  getUsageDashboard: vi.fn().mockResolvedValue({total:{},week:{},month:{},days:[]}),
}));
vi.mock("../src/lib/agentStream", () => ({ AgentStream: class {
  start(history: unknown, tools: unknown, callbacks: {done: typeof fixture.done; error: typeof fixture.error}) { fixture.start(history,tools); fixture.done=callbacks.done; fixture.error=callbacks.error; }
  cancel() {} dispose() {}
} }));
vi.mock("../src/components/PetOverlay", () => ({ PetOverlay: () => null, PetMenuPanel: () => null, petAnim: () => "", WHISPERS: [] }));
const props = {state:{ schedule:[],todo:[],txn:[],accounts:[],settings:{budget:0,reduceTransparency:false,taskFile:""}},createRecord:vi.fn(),removeRecord:vi.fn(),runAgentAction:vi.fn(),undoAgentAction:vi.fn(),showToast:vi.fn()};
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  fixture.sessions.clear(); fixture.start.mockClear(); fixture.failSave=false; localStorage.clear(); HTMLElement.prototype.scrollTo=vi.fn();
  vi.mocked(invoke).mockImplementation(async name => name === "has_api_key" ? true : name === "deepseek_models" ? FALLBACK_MODELS : name === "agent_workspace_pick" ? {id:"grant",path:"D:\\Fixture"} : name === "agent_artifact_save" ? "D:\\Fixture\\成果.md" : null);
});
afterEach(async () => { cleanup(); await act(async () => {}); });
async function ready() { await waitFor(() => expect((screen.getByRole("button",{name:"发送",exact:true}) as HTMLButtonElement).disabled).toBe(false)); }
async function send(q:string) { await ready(); fireEvent.change(screen.getByRole("textbox"),{target:{value:q}}); await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"发送",exact:true}));}); }
async function done(content:string, calls:ToolDoneResp["tool_calls"]=[]) { await act(async()=>{ await fixture.done!({requestId:"test",content,tool_calls:calls,usage:{token_in:120,token_out:30}},()=>true); }); }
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
  await send("创建项目方案");
  expect(JSON.stringify(fixture.start.mock.calls[0][1])).toContain("create_artifact");
  await done("",[{id:"plan",function:{name:"update_work_plan",arguments:JSON.stringify({steps:[{title:"制作方案",status:"running"}]})}},{id:"file",function:{name:"create_artifact",arguments:JSON.stringify({name:"成果.md",format:"md",title:"项目方案",content:"# 项目\n具体方案"})}}]);
  expect(screen.getByText("成果.md")).toBeTruthy(); expect(invoke).toHaveBeenCalledWith("agent_artifact_save", expect.objectContaining({workspaceId:"grant",name:"成果.md"}));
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
  await send("保留这段文字"); expect(fixture.start).not.toHaveBeenCalled(); expect(screen.getByRole("alert").textContent).toContain("disk full"); expect(screen.getByText("保留这段文字")).toBeTruthy();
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
  expect(screen.getByText(/请在设置中配置 DeepSeek API Key/)).toBeTruthy();
});

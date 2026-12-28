import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { AgentView } from "../src/components/views/AgentView";
import { AgentPanel } from "../src/components/AgentPanel";
import { LocalModelSettings } from "../src/components/LocalAgentControls";
import { AGENT_OPTIONS_KEY, ON_DEMAND_AGENT_OPTIONS_KEY, FALLBACK_MODELS, providerModels } from "../src/lib/agentModels";
import { newSession, editSession, persistSession, readSession, removeSessions, listSessions, saveSessionWorkspace, type AgentSession } from "../src/lib/agentConversation";
import type { ToolDoneResp } from "../src/lib/agentStream";
import { invoke } from "@tauri-apps/api/core";
import { listSessionMemory, saveAgentSession, saveMemory } from "../src/lib/db";
import { setFollowUpMode } from "../src/lib/agentTurn";
import { player } from "../src/lib/player";
import { saveWebSearchSource } from "../src/lib/webSearchSettings";
const fixture = vi.hoisted(() => ({ sessions: new Map<string, AgentSession>(), failSave: false, failDelete: false, start: vi.fn(), interrupted: vi.fn(), done: null as null | ((r: ToolDoneResp, c: () => boolean) => Promise<void>), error: null as null | ((e: unknown) => void), delta: null as null | ((text: string) => void) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../src/lib/db", () => ({
  readAgentProfile: vi.fn().mockResolvedValue(null), writeAgentProfile: vi.fn().mockResolvedValue(undefined),
  loadAgentSessions: vi.fn(async () => [...fixture.sessions.values()].sort((a,b) => b.updated - a.updated)),
  loadAgentSession: vi.fn(async (id: string) => fixture.sessions.get(id)),
  saveAgentSession: vi.fn(async (s: AgentSession) => { if (fixture.failSave) throw Error("disk full"); fixture.sessions.set(s.id, structuredClone(s)); }),
  deleteAgentSessions: vi.fn(async (ids: string[]) => { if (fixture.failDelete) throw Error("delete failed"); ids.forEach(id => fixture.sessions.delete(id)); }),
  listAgentActions: vi.fn().mockResolvedValue([]), listSessionMemory: vi.fn(), saveMemory: vi.fn(),
  getUsageDashboard: vi.fn().mockResolvedValue({total:{},week:{},month:{},days:[]}),
}));
vi.mock("../src/lib/agentStream", () => ({ AgentStream: class {
  streaming = false;
  start(history: unknown, tools: unknown, callbacks: {done: NonNullable<typeof fixture.done>; error: typeof fixture.error; delta: NonNullable<typeof fixture.delta>}, options: unknown, research?: unknown, context?: number) {
    this.streaming = true;
    fixture.start(history,tools,options,...(research ? [research] : []), ...(context ? [context] : []));
    fixture.done = (result, current) => { this.streaming = false; return callbacks.done(result, current); };
    fixture.error=callbacks.error;
    fixture.delta=callbacks.delta;
  }
  async interruptStreaming() { if (!this.streaming) return false; this.streaming = false; fixture.interrupted(); return true; }
  cancel() { this.streaming = false; }
  dispose() { this.cancel(); }
} }));
vi.mock("../src/components/PetOverlay", () => ({ PetOverlay: () => null, PetMenuPanel: () => null, petAnim: () => "", WHISPERS: [] }));
const props = {state:{ schedule:[],todo:[],txn:[],accounts:[],settings:{budget:0,reduceTransparency:false,taskFile:""}},createRecord:vi.fn(),removeRecord:vi.fn(),runAgentAction:vi.fn(),undoAgentAction:vi.fn(),showToast:vi.fn()};
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  fixture.sessions.clear(); fixture.start.mockClear(); fixture.interrupted.mockClear(); fixture.failSave=false; fixture.failDelete=false; localStorage.clear(); localStorage.setItem("wb_chat_channel","web"); localStorage.setItem("wb_chat_drawer_channel","web"); HTMLElement.prototype.scrollTo=vi.fn();
  vi.mocked(listSessionMemory).mockReset().mockResolvedValue([]);
  vi.mocked(saveMemory).mockClear().mockResolvedValue(undefined);
  vi.mocked(invoke).mockImplementation(async name => name === "has_api_key" ? true : name === "deepseek_models" ? FALLBACK_MODELS : name === "agent_workspace_pick" ? {id:"grant",path:"D:\\Fixture"} : name === "agent_file_store" ? {id:"a".repeat(64)} : name === "agent_artifact_save" ? "D:\\Fixture\\成果.md" : null);
});
afterEach(async () => { cleanup(); await act(async () => {}); });
async function ready() { await waitFor(() => expect((screen.getByRole("button",{name:"发送",exact:true}) as HTMLButtonElement).disabled).toBe(false)); }
async function send(q:string) { await ready(); fireEvent.change(screen.getByRole("textbox"),{target:{value:q}}); await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"发送",exact:true}));}); }
async function done(content:string, calls:ToolDoneResp["tool_calls"]=[]) { await act(async()=>{ await fixture.done!({requestId:"test",content,tool_calls:calls,usage:{token_in:120,token_out:30}},()=>true); }); }

it("renders reply Markdown without exposing decoration or activating model-supplied HTML and images", async () => {
  render(<AgentView {...props} chatOnly requireApi />);
  await send("保留用户输入里的 **符号**");
  await done("### ✍️ 文本处理\n\n- 这是 **重点**。\n\n```txt\n### **原样保留**\n```\n\n![图片说明](https://example.com/model.png)\n\n<img src=x>");
  expect(screen.getByText("保留用户输入里的 **符号**", { selector: ".chat-content" })).toBeTruthy();
  const reply = (await screen.findByRole("heading", { name: "文本处理" }, { timeout: 8000 })).closest(".agent-reply")!;
  expect(reply.querySelector("strong")?.textContent).toBe("重点");
  expect(reply.querySelector("code")?.textContent).toBe("### **原样保留**\n");
  expect(reply.querySelector("img")).toBeNull();
  expect(reply.textContent).toContain("图片说明");
  expect([...fixture.sessions.values()][0].chat[1].content).toContain("### ✍️ 文本处理");
});

it("answers the device weekday and finds the most recent matching calendar event locally", async () => {
  installDefaultLocalModelFixture();
  const exam = { id: "exam", 标题: "数据结构期中考试", 日期: "2020-11-12", 开始时间: "15:00", 结束时间: "17:00", 地点: "A4-205", 备注: "", 全天: false, remind: false };
  const schedule = [exam, { ...exam, id: "older", 日期: "2019-11-12" },
    { ...exam, id: "future", 日期: "9999-11-12" }, { ...exam, id: "other", 标题: "线性代数考试", 日期: "2020-11-13" }];
  render(<AgentView {...props} state={{ ...props.state, schedule }} unifiedChat chatOnly />);
  const weekday = new Date().toLocaleDateString("zh-CN", { weekday: "long" });
  await send("今天星期几");
  expect(screen.getByText(new RegExp(`今天是.*${weekday}`))).toBeTruthy();
  await send("上一次数据结构考试是什么时候");
  expect(await screen.findByText("2020-11-12 · 15:00–17:00 · 数据结构期中考试 · A4-205")).toBeTruthy();
  await send("上一次英语考试是什么时候");
  expect(screen.getByText("工作台日历里没有找到符合条件的日程。")).toBeTruthy();
  expect(fixture.start).not.toHaveBeenCalled();
});

it("lists combined playlists, reads their songs, and confirms the named playlist before playback", async () => {
  installDefaultLocalModelFixture();
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  const song = { id: "rain", source: "local", name: "雨季", artist: "歌手", pic: "", album: "", durationMs: 180000 } as const;
  let itemSource = "local";
  const records = [{ id: "regular", name: "通勤", track_count: 0, combined: false }, { id: "mix", name: "通勤", track_count: 1, combined: true }];
  vi.mocked(invoke).mockImplementation(async (name, args) => name === "playlist_list" ? records : name === "playlist_items" && args?.id === "mix"
    ? [{ id: "entry", song: { ...song, source: itemSource }, valid: true }] : fallback(name, args));
  const play = vi.spyOn(player, "playPlaylist").mockResolvedValue(undefined);
  const selected = vi.spyOn(player, "song", "get").mockReturnValue(song);
  const wasPlaying = player.playing;
  player.playing = true;
  try {
    render(<AgentView {...props} unifiedChat chatOnly desktop={{ settings: () => ({}), change: vi.fn(), shortcut: vi.fn() }} />);
    await send("我的综合歌单");
    expect(await screen.findByText("通勤 · 综合歌单 · 1 首")).toBeTruthy();
    await send("综合歌单《通勤》里有哪些歌");
    expect(await screen.findByText(/雨季 · 歌手/)).toBeTruthy();
    await send("播放综合歌单《通勤》");
    expect(play).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
    expect(play).toHaveBeenCalledExactlyOnceWith([song], 0, true, "mix");
    itemSource = "netease";
    await send("仅本地，播放综合歌单《通勤》");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
    expect(await screen.findByText(/歌单含在线歌曲/)).toBeTruthy();
    expect(play).toHaveBeenCalledTimes(1);
    await send("播放队列");
    expect(await screen.findByText(/播放队列共 \d+ 首/)).toBeTruthy();
    expect(fixture.start).not.toHaveBeenCalled();
  } finally { selected.mockRestore(); play.mockRestore(); player.playing = wasPlaying; }
});

it("uses actual ledger rows and only saves a local memory after confirmation", async () => {
  installDefaultLocalModelFixture();
  const rows = [{ id: "1", 类型: "支出" as const, 金额: 32, 分类: "午饭", 账户: "现金", 日期: "2024-07-12", 备注: "" }];
  render(<AgentView {...props} state={{ ...props.state, txn: rows }} unifiedChat chatOnly />);
  await send("最近支出明细");
  expect(await screen.findByText(/午饭 · 现金/)).toBeTruthy();
  await send("记住我喜欢简短回复");
  expect(saveMemory).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "取消", exact: true })));
  expect(saveMemory).not.toHaveBeenCalled();
  await send("记住我喜欢简短回复");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
  expect(saveMemory).toHaveBeenCalledExactlyOnceWith("我喜欢简短回复", "chat", expect.any(String));
  expect(fixture.start).not.toHaveBeenCalled();
});

it("reads the connected task plan and confirms catalog app launches using only saved targets", async () => {
  installDefaultLocalModelFixture();
  const { saveApps } = await import("../src/lib/apps");
  saveApps([{ id: "registered", name: "测试笔记", category: "办公", target: "D:\\fixture\\notes.exe", star: true }]);
  const plan = { path: "fixture", lines: [], groups: [], tasks: [{ section: "验收", text: "核对进度", checked: true, lineNo: 3 }] };
  render(<AgentView {...props} unifiedChat chatOnly desktop={{ plan: () => plan, settings: () => ({}), change: vi.fn(), shortcut: vi.fn() }} />);
  await send("任务计划进度");
  expect(await screen.findByText(/验收 · 核对进度/)).toBeTruthy();
  await send("常用应用有哪些");
  expect(await screen.findByText(/测试笔记 · 办公/)).toBeTruthy();
  await send("打开应用 测试笔记");
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "launch_app")).toHaveLength(0);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
  expect(invoke).toHaveBeenCalledWith("launch_app", { target: "D:\\fixture\\notes.exe", localName: null });
  expect(fixture.start).not.toHaveBeenCalled();
});

function mockConfirmedPlayback() {
  const previousPlaying = player.playing, previousMode = player.mode;
  let queued: typeof player.queue = [];
  let currentSong: typeof player.song = null;
  const queue = vi.spyOn(player, "queue", "get").mockImplementation(() => queued);
  const song = vi.spyOn(player, "song", "get").mockImplementation(() => currentSong);
  const play = vi.spyOn(player, "setQueue").mockImplementation(async (tracks, index) => {
    queued = tracks;
    currentSong = tracks[index] ?? null;
    player.playing = !!currentSong;
  });
  return { play, restore: () => {
    play.mockRestore();
    song.mockRestore();
    queue.mockRestore();
    player.playing = previousPlaying;
    player.mode = previousMode;
  } };
}

it("matches local music by title and artist and only starts the exact track after confirmation", async () => {
  installDefaultLocalModelFixture();
  const invokeDefault = vi.mocked(invoke).getMockImplementation()!;
  const track = { id: "target", title: "11", artists: ["邓紫棋"], availability: "available" };
  const previous = { ...track, id: "rain", title: "雨季", artists: ["曾沛慈"] };
  vi.mocked(invoke).mockImplementation(async (name, args) => name === "library_list"
    ? { roots: [], tracks: [previous, track, { ...track, id: "wrong-artist", artists: ["另一位歌手"] }, { ...track, id: "wrong-title", title: "1.1" }] }
    : invokeDefault(name, args));
  const { play, restore } = mockConfirmedPlayback();
  try {
    render(<AgentView {...props} unifiedChat chatOnly desktop={{ settings: () => ({}), change: vi.fn(), shortcut: vi.fn() }} />);
    await send("放一首曾沛慈的雨季");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
    expect(play).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: "rain" })], 0);
    play.mockClear();
    await send("换一首邓紫棋的11");
    expect(screen.getByText("播放《11 · 邓紫棋》")).toBeTruthy();
    expect(play).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "取消", exact: true })));
    expect(play).not.toHaveBeenCalled();
    await send("换一首邓紫棋的11");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
    expect(play).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: "target", source: "local" })], 0);
    expect(screen.getByText("正在播放《11》 · 邓紫棋。")).toBeTruthy();
    await send("换一首邓紫棋的不存在");
    expect(screen.getByText(/本地曲库未找到邓紫棋的《不存在》。.*标签写法不同/)).toBeTruthy();
    expect(fixture.start).not.toHaveBeenCalled();
  } finally {
    restore();
  }
});

it("hides raw local tool text during streaming and removes it from saved replies and future prompts", async () => {
  installDefaultLocalModelFixture();
  const raw = "<tool_call>\n<function=play_music>\n<parameter=source>\nlocal\n</parameter>\n<parameter=note";
  const old = newSession("chat");
  old.chat = [{ role: "user", content: "旧请求" }, { role: "assistant", content: raw }];
  old.history = [{ role: "system", content: "system" }, { role: "user", content: "snapshot" }, ...old.chat.map(({ role, content }) => ({ role, content }))];
  await persistSession(old);
  render(<AgentView {...props} unifiedChat chatOnly />);
  const warning = "模型返回了无效的工具调用，这条调用未执行。请重试。";
  expect(await screen.findByText(warning)).toBeTruthy();
  await send("根据上一条要求添加一个待办");
  expect(JSON.stringify(fixture.start.mock.calls[0][0])).not.toContain("<tool_call>");
  act(() => fixture.delta!("<tool_ca"));
  expect(screen.queryByText(/<tool_ca/)).toBeNull();
  act(() => fixture.delta!(raw.slice("<tool_ca".length)));
  expect(screen.queryByText(/<function=play_music>|<parameter/)).toBeNull();
  await act(async () => fixture.done!({ requestId: "test", content: raw, finish_reason: "length", usage: null,
    tool_calls: [{ id: "cut", function: { name: "create_todo", arguments: '{"标题":"测试"}' } }] }, () => true));
  expect(screen.getAllByText(warning)).toHaveLength(2);
  expect(screen.queryByRole("button", { name: "确认执行" })).toBeNull();
  const saved = await readSession(old.id);
  expect(saved.chat.at(-1)?.content).toBe(warning);
  expect(saved.history.at(-1)?.content).toBe(warning);
  await send("读取我的待办记录");
  await done(raw, [{ id: "valid", function: { name: "query_todo", arguments: "{}" } }]);
  expect(screen.getByText("无待办")).toBeTruthy();
  expect((await readSession(old.id)).history.some(message => message.content === null && Array.isArray(message.tool_calls))).toBe(true);
});

it("offers five tagged versions with durations in the chat and confirms the chosen version by its library ID", async () => {
  installDefaultLocalModelFixture();
  const invokeDefault = vi.mocked(invoke).getMockImplementation()!;
  const tracks = [161000, 208000, 200000, null, 222000, 277000].map((duration_ms, index) => ({
    id: `version-${index + 1}`, title: "11", artists: ["邓紫棋"], duration_ms,
    album: `专辑 ${index + 1}`, canonical_path: `D:\\Fixture\\version-${index + 1}.flac`, availability: "available",
  }));
  vi.mocked(invoke).mockImplementation(async (name, args) => name === "library_list"
    ? { roots: [], tracks: [{ ...tracks[0], id: "wrong-artist", artists: ["另一位歌手"] }, ...tracks] }
    : invokeDefault(name, args));
  const { play, restore } = mockConfirmedPlayback();
  const desktop = { settings: () => ({}), change: vi.fn(), shortcut: vi.fn() };
  try {
    const view = render(<AgentView {...props} unifiedChat chatOnly desktop={desktop} />);
    await send("帮我放一首邓紫棋的11");
    const options = await screen.findByRole("list", { name: "本地歌曲版本" });
    expect(within(options).getAllByRole("button")).toHaveLength(5);
    expect(within(options).getByText("邓紫棋 · 专辑 3")).toBeTruthy();
    expect(within(options).getByText("3:20")).toBeTruthy();
    expect(within(options).getByText("时长未知")).toBeTruthy();
    expect(within(options).queryByText(/专辑 6|另一位歌手/)).toBeNull();
    expect(screen.queryByRole("button", { name: "确认执行" })).toBeNull();
    expect(play).not.toHaveBeenCalled();
    view.unmount();

    render(<AgentView {...props} unifiedChat chatOnly desktop={desktop} />);
    const restored = within(await screen.findByRole("list", { name: "本地歌曲版本" }));
    tracks[0].availability = "missing";
    await act(async () => fireEvent.click(restored.getByRole("button", { name: /专辑 1/ })));
    expect(props.showToast).toHaveBeenCalledWith("这个版本已不在本地曲库或文件不可用。");
    expect(screen.queryByRole("button", { name: "确认执行" })).toBeNull();
    fireEvent.click(restored.getByRole("button", { name: /专辑 3/ }));
    expect(await screen.findByText("播放《11 · 邓紫棋》 · 专辑 3 · 3:20 · version-3.flac")).toBeTruthy();
    expect(play).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
    expect(play).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: "version-3", source: "local" })], 0);
    expect(fixture.start).not.toHaveBeenCalled();
  } finally {
    restore();
  }
});

it("interrupts generation immediately, keeps unchanged requirements and saves one duration for the whole turn", async () => {
  render(<AgentView {...props} chatOnly requireApi />);
  await send("写一份周五发给组员的报告，保留风险部分");
  const composer = screen.getByRole("textbox", { name: "消息" });
  fireEvent.change(composer, { target: { value: "改成周一发布，格式换成清单" } });
  expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "运行中发送方式" }).value).toBe("steer");
  fireEvent.click(screen.getByRole("button", { name: "插队发送" }));
  await waitFor(() => expect(fixture.start).toHaveBeenCalledTimes(2));
  expect(fixture.interrupted).toHaveBeenCalledOnce();
  const prompt = JSON.stringify(fixture.start.mock.calls[1][0]);
  expect(prompt).toContain("保留风险部分");
  expect(prompt).toContain("改成周一发布，格式换成清单");
  expect(prompt).toContain("未涉及的要求继续执行");
  expect(prompt).not.toContain("agentMessageId");
  await done("周一发布清单和风险部分已整理");
  expect(screen.getAllByText(/用时/)).toHaveLength(1);
  const saved = [...fixture.sessions.values()][0];
  expect(saved.chat).toHaveLength(3);
  expect(saved.chat[2].durationMs).toBeGreaterThanOrEqual(0);
});

it("queues by preference, allows a one-message keyboard override and sends the queue after the reply", async () => {
  setFollowUpMode("queue");
  render(<AgentView {...props} chatOnly requireApi />);
  await send("原任务");
  const composer = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "消息" });
  fireEvent.change(composer, { target: { value: "下一轮单独执行" } });
  fireEvent.click(screen.getByRole("button", { name: "排队发送" }));
  expect(fixture.start).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("list", { name: "待发送消息" }).textContent).toContain("下一轮单独执行");
  fireEvent.change(composer, { target: { value: "只修改本轮交付格式" } });
  fireEvent.keyDown(composer, { key: "Enter", ctrlKey: true, shiftKey: true });
  await waitFor(() => expect(fixture.start).toHaveBeenCalledTimes(2));
  expect(JSON.stringify(fixture.start.mock.calls[1][0])).not.toContain("下一轮单独执行");
  fireEvent.change(composer, { target: { value: "未发送的草稿" } });
  await done("本轮完成");
  await waitFor(() => expect(fixture.start).toHaveBeenCalledTimes(3));
  expect(JSON.stringify(fixture.start.mock.calls[2][0])).toContain("下一轮单独执行");
  expect(composer.value).toBe("未发送的草稿");
  await done("排队任务完成");
});

it("cancels an edit and repeatedly reruns the same message in its original conversation", async () => {
  render(<AgentView {...props} chatOnly requireApi />);
  await send("前置要求"); await done("前置结果");
  await send("旧任务文本"); await done("旧任务回复");
  await send("之后发送的任务"); await done("之后的回复");
  const original = [...fixture.sessions.values()][0];
  const firstEdit = () => fireEvent.click(screen.getAllByRole("button", { name: "编辑消息" })[1]);
  const editValue = (value: string) => fireEvent.change(screen.getByRole("textbox", { name: "编辑消息内容" }), { target: { value } });
  firstEdit();
  editValue("取消的草稿");
  fireEvent.click(screen.getByRole("button", { name: "取消", exact: true }));
  expect(screen.getByText("旧任务文本", { selector: ".chat-content" })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "编辑消息内容" })).toBeNull();
  expect(fixture.start).toHaveBeenCalledTimes(3);
  firstEdit();
  editValue("Esc 取消的草稿");
  fireEvent.keyDown(screen.getByRole("textbox", { name: "编辑消息内容" }), { key: "Escape" });
  expect(screen.queryByRole("textbox", { name: "编辑消息内容" })).toBeNull();
  firstEdit();
  editValue("点击空白取消的草稿");
  fireEvent.pointerDown(screen.getByRole("textbox", { name: "编辑消息内容" }));
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "编辑消息内容" }).value).toBe("点击空白取消的草稿");
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("textbox", { name: "编辑消息内容" })).toBeNull();
  expect(fixture.start).toHaveBeenCalledTimes(3);
  firstEdit();
  editValue("修改后的任务文本");
  fireEvent.click(screen.getByRole("button", { name: "保存并重跑" }));
  await waitFor(() => expect(fixture.start).toHaveBeenCalledTimes(4));
  const request = JSON.stringify(fixture.start.mock.calls[3][0]);
  expect(request).toContain("前置要求");
  expect(request).toContain("前置结果");
  expect(request).toContain("修改后的任务文本");
  expect(request).not.toContain("旧任务回复");
  expect(request).not.toContain("之后发送的任务");
  await done("重跑完成");
  const edited = fixture.sessions.get(original.id)!;
  expect(edited.chat.map(row => row.content)).toEqual(["前置要求", "前置结果", "修改后的任务文本", "重跑完成"]);
  expect(edited.replacedTurns?.[0].messages.map(row => row.content)).toEqual(["旧任务文本", "旧任务回复", "之后发送的任务", "之后的回复"]);
  expect(edited.editedFrom).toBeUndefined();
  expect(edited.title).toBe(original.title);
  expect(edited.chat[2].id).toBe(original.chat[2].id);
  firstEdit();
  fireEvent.click(screen.getByRole("button", { name: "保存并重跑" }));
  await waitFor(() => expect(fixture.start).toHaveBeenCalledTimes(5));
  await done("使用原文重跑");
  firstEdit();
  editValue("第二次修改");
  fireEvent.click(screen.getByRole("button", { name: "保存并重跑" }));
  await waitFor(() => expect(fixture.start).toHaveBeenCalledTimes(6));
  await done("第二次修改后的回复");
  expect(fixture.sessions.size).toBe(1);
  expect(fixture.sessions.get(original.id)?.chat.map(row => row.content)).toEqual(["前置要求", "前置结果", "第二次修改", "第二次修改后的回复"]);
  expect(screen.getAllByText("查看编辑前的记录", { selector: "summary" })).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "打开原会话" })).toBeNull();
});

it("grounds API collaboration in the current date and rejects stale forecasts, including on same-chat rerun", async () => {
  vi.setSystemTime(new Date("2026-11-24T09:25:00Z"));
  try {
    installDefaultLocalModelFixture();
    render(<AgentView {...props} unifiedChat chatOnly />);
    const toggle = screen.getByRole("button", { name: "智能搜索" });
    await waitFor(() => expect(toggle.getAttribute("data-unavailable")).toBe("false"));
    fireEvent.click(toggle);
    await send("今天星期几");
    expect(screen.getByText(/今天是.*星期/)).toBeTruthy();
    expect(fixture.start).not.toHaveBeenCalled();
    await send("本地保留的私有记录"); await done("本地回复");
    fireEvent.click(toggle);
    await send("今天广州天气怎么样");
    const [messages, tools, , research] = fixture.start.mock.calls.at(-1)!;
    expect(messages[0].content).toContain("2026-11-24T09:25:00.000Z");
    expect(messages[0].content).toContain("按查询地点的时区换算目标日期");
    expect(JSON.stringify(messages)).not.toContain("本地保留的私有记录");
    expect(tools).toEqual([]);
    expect(research).toEqual({ mode: "search", title: false });
    const reply = async (content: string, title: string) => act(async () => fixture.done!({ requestId: "test", content, tool_calls: [], usage: null,
      annotations: [{ type: "url_citation", url_citation: { url: "https://example.com/forecast", title } }] }, () => true));
    await reply("广州今天（7月9日）有雨。", "2026年07月09日 广州天气");
    expect(screen.getByText(/无法核实所查日期的天气/)).toBeTruthy();
    expect(screen.queryByText("广州今天（7月9日）有雨。")).toBeNull();
    expect(screen.queryByRole("button", { name: "2026年07月09日 广州天气" })).toBeNull();
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getAllByRole("button", { name: "编辑消息" }).at(-1)!);
    fireEvent.click(screen.getByRole("button", { name: "保存并重跑" }));
    await waitFor(() => expect(fixture.start).toHaveBeenCalledTimes(3));
    expect(fixture.start.mock.calls.at(-1)?.[3]).toEqual({ mode: "search", title: false });
    await reply("广州 2026-11-24 有雨。", "2026年11月24日 广州天气");
    expect(screen.getByText("广州 2026-11-24 有雨。")).toBeTruthy();
    expect(screen.getByRole("button", { name: "2026年11月24日 广州天气" })).toBeTruthy();
    expect(fixture.sessions.size).toBe(1);
  } finally { vi.useRealTimers(); }
});

it("keeps the original messages and edit draft if saving an in-place edit fails", async () => {
  render(<AgentView {...props} chatOnly requireApi />);
  await send("原问题"); await done("原回答");
  const original = [...fixture.sessions.values()][0];
  const save = vi.mocked(saveAgentSession).getMockImplementation()!;
  vi.mocked(saveAgentSession).mockImplementation(async (session) => {
    if (session.replacedTurns?.length) throw Error("disk full");
    return save(session);
  });
  try {
    fireEvent.click(screen.getByRole("button", { name: "编辑消息" }));
    fireEvent.change(screen.getByRole("textbox", { name: "编辑消息内容" }), { target: { value: "尚未写入的修改" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "保存并重跑" })));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "编辑消息内容" }).value).toBe("尚未写入的修改");
    expect((await readSession(original.id)).chat.map(row => row.content)).toEqual(["原问题", "原回答"]);
    expect(fixture.start).toHaveBeenCalledOnce();
    expect(props.showToast).toHaveBeenCalledWith(expect.stringContaining("修改尚未保存"));
  } finally { vi.mocked(saveAgentSession).mockImplementation(save); }
});

it("retains the last unsaved conversation when a speculative edit also fails", async () => {
  const session = newSession("chat");
  fixture.failSave = true;
  try {
    await expect(persistSession({ ...session, title: "待重试的原会话" })).rejects.toThrow();
    await expect(persistSession({ ...session, title: "未提交的编辑" }, false)).rejects.toThrow();
    expect((await readSession(session.id)).title).toBe("待重试的原会话");
  } finally {
    fixture.failSave = false;
    await removeSessions([session.id]);
  }
});

it("steers after the ongoing approved write and skips the rest of the old batch", async () => {
  let finishWrite!: (result: { result: string; undo_payload: null }) => void;
  const write = vi.fn(() => new Promise<{ result: string; undo_payload: null }>(resolve => { finishWrite = resolve; }));
  render(<AgentView {...props} chatOnly requireApi runAgentAction={write} />);
  await send("新增两个待办");
  await done("", ["第一个待办", "原第二个待办"].map((title, i) => ({ id: String(i), function: { name: "create_todo", arguments: JSON.stringify({ 标题: title }) } })));
  fireEvent.click(screen.getByRole("button", { name: "确认执行" }));
  await waitFor(() => expect(write).toHaveBeenCalledOnce());
  fireEvent.change(screen.getByRole("textbox", { name: "消息" }), { target: { value: "第二个待办换成发报告" } });
  fireEvent.click(screen.getByRole("button", { name: "插队发送" }));
  expect(fixture.start).toHaveBeenCalledTimes(1);
  await act(async () => finishWrite({ result: "第一个待办已建立", undo_payload: null }));
  await waitFor(() => expect(fixture.start).toHaveBeenCalledTimes(2));
  expect(write).toHaveBeenCalledOnce();
  const request = JSON.stringify(fixture.start.mock.calls[1][0]);
  expect(request).toContain("第一个待办已建立");
  expect(request).toContain("本操作未开始");
  expect(request).toContain("第二个待办换成发报告");
  await done("已重新规划");
});

it("cancels an in-progress Work web read when the user steers away from research", async () => {
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  let researchId: string | undefined;
  let abortResearch!: () => void;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "deepseek_research") {
      researchId = (args as { requestId: string }).requestId;
      return new Promise((_resolve, reject) => { abortResearch = () => reject(Error("请求已取消")); });
    }
    if (command === "cancel_request" && (args as { requestId: string }).requestId === researchId) abortResearch();
    return fallback(command, args);
  });
  render(<AgentView {...props} workOnly requireApi />);
  await send("读 https://example.com/ 然后整理风险清单");
  await waitFor(() => expect(researchId).toBeTruthy());
  expect(fixture.start).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("textbox", { name: "消息" }), { target: { value: "不用读网页，按现有资料整理风险清单" } });
  fireEvent.click(screen.getByRole("button", { name: "插队发送" }));
  await waitFor(() => expect(fixture.start).toHaveBeenCalledOnce());
  expect(invoke).toHaveBeenCalledWith("cancel_request", { requestId: researchId });
  expect(JSON.stringify(fixture.start.mock.calls[0][0])).toContain("不用读网页，按现有资料整理风险清单");
  expect(JSON.stringify(fixture.start.mock.calls[0][1])).not.toContain('"name":"research_web"');
  await done("风险清单已整理");
});

function installDefaultLocalModelFixture() {
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (name, args) => name === "local_model_status"
    ? { path: "D:\\Hourchord\\models", ready: true, runtime: true, busy: false, received: 1280835840, size: 1280835840 }
    : fallback(name, args));
}

it("starts a fresh side conversation with the selected excerpt and keeps it out of later prompts", async () => {
  const main = { ...newSession("work"), title: "主任务",
    chat: [{ role: "assistant" as const, content: "所选的原文。主任务其他文字。" }] };
  fixture.sessions.set(main.id, main);
  render(<AgentPanel {...props} chatOnly surface="side" initialQuote={{
    id: "selected", sessionId: main.id, mode: main.mode, title: main.title, role: "assistant", text: "所选的原文。", permScope: [],
  }}/>);
  await ready();
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "消息" }).value).toBe("");
  expect(screen.getByText("1 条引用")).toBeTruthy();
  await send("解释一下");
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[0])).toContain("所选的原文。");
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[0])).not.toContain("主任务其他文字。");
  const side = [...fixture.sessions.values()].find(value => value.surface === "side")!;
  expect(side.mode).toBe("chat");
  expect(side.chat[0].content).toBe("解释一下");
  expect(side.chat[0].quotes?.[0].sessionId).toBe(main.id);
  expect(fixture.sessions.get(main.id)).toEqual(main);
  await done("独立会话的回答");
  await send("再问一个问题");
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[0])).not.toContain("所选的原文。");
  await done("完成");
});

it.each(["chat", "work"] as const)("sends selected %s excerpts for one turn without importing memory or attachments", async sourceMode => {
  const { createMemoryShareMeta, defaultAgentPermissions, saveAgentPermissions, updateCategoryPermission } = await import("../src/lib/agentPermissions");
  const remoteTarget = { provider: "deepseek", model: "deepseek-flash" };
  const perms = updateCategoryPermission(defaultAgentPermissions(), "memory", { remote: true }, remoteTarget);
  await saveAgentPermissions(perms);
  const source = { ...newSession(sourceMode), title: "引用来源",
    chat: [{ role: "user" as const, content: "原始消息" }],
    workspace: { id: "private-workspace-grant", path: "D:/private-workspace-path" },
    history: [{ role: "system", content: "private-source-system" }, { role: "tool", content: "private-tool-result" }],
    artifacts: sourceMode === "work" ? [
      { id: "readable", name: "进度.md", format: "md" as const, title: "", content: "真实产物正文", bytes: 100, permScope: [] },
      { id: "opaque", name: "data.dat", format: "binary" as const, title: "", content: "private-binary-data", bytes: 100, permScope: [] },
    ] : [],
  };
  fixture.sessions.set(source.id, source);
  vi.mocked(listSessionMemory).mockImplementation(async (mode, id, includeManual) =>
    mode === sourceMode && id === source.id && !includeManual ? [
      { id: "scoped", content: "所选会话记忆", created_at: 1, share_remote: 1, share_meta: JSON.stringify(createMemoryShareMeta("所选会话记忆", perms, remoteTarget)) },
      { id: "unshared", content: "未授权的会话记忆", created_at: 2, share_remote: 0, share_meta: null },
    ] : []);
  localStorage.setItem("wb_chat_channel", "api");
  render(<AgentPanel {...props} />);
  if (sourceMode === "chat") {
    fireEvent.click(screen.getByRole("button", { name: "Work", exact: true }));
  }
  await ready();
  const input = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "消息" });
  fireEvent.change(input, { target: { value: "请接续 @引用" } });
  await screen.findByRole("option", { name: /引用来源/ });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(screen.getByRole("list", { name: "待发送的会话引用" })).toBeTruthy();
  expect(input.value.trim()).toBe("请接续");
  expect(fixture.start).not.toHaveBeenCalled();
  fixture.sessions.set(source.id, { ...source, chat: [{ role: "user", content: "发送时的最新消息" }] });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "发送", exact: true })));
  const first = fixture.start.mock.calls.at(-1)!;
  const context = JSON.stringify(first[0]);
  expect(context).toContain("请接续");
  expect(context).toContain("发送时的最新消息");
  expect(context).toContain("所选会话记忆");
  if (sourceMode === "work") expect(context).toContain("真实产物正文");
  for (const omitted of ["原始消息", "private-workspace", "private-tool-result", "private-source-system", "private-binary-data", "未授权的会话记忆"]) {
    expect(context).not.toContain(omitted);
  }
  expect(JSON.stringify(first[1])).not.toContain('"name":"save_memory"');
  // Ignore a provider that nevertheless proposes a memory write, and keep the reference during tool continuation.
  await done("", [{ id: "memory", function: { name: "save_memory", arguments: '{"内容":"不应写入"}' } }]);
  expect(saveMemory).not.toHaveBeenCalled();
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)![0])).toContain("发送时的最新消息");
  await done("已接续。");
  expect(screen.getByRole("list", { name: "已引用的会话" })).toBeTruthy();
  const target = [...fixture.sessions.values()].find(value => value.mode !== sourceMode)!;
  expect(target.chat[0].references).toEqual([expect.objectContaining({ id: source.id, mode: sourceMode })]);
  expect(JSON.stringify(target.history)).not.toContain("发送时的最新消息");
  vi.mocked(listSessionMemory).mockClear();
  await send("继续这个会话");
  expect(listSessionMemory).not.toHaveBeenCalledWith(sourceMode, source.id, false);
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)![0])).not.toContain("所选会话记忆");
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)![0])).not.toContain("发送时的最新消息");
  await done("继续完成。");
});

it("keeps the draft and avoids sending a placeholder if the selected source disappears", async () => {
  const source = { ...newSession("work"), title: "将被删除的会话", chat: [{ role: "user" as const, content: "旧消息" }] };
  fixture.sessions.set(source.id, source);
  render(<AgentView {...props} chatOnly />);
  await ready();
  fireEvent.click(screen.getByRole("button", { name: "引用会话", exact: true }));
  fireEvent.click(await screen.findByRole("option", { name: /将被删除的会话/ }));
  await act(async () => removeSessions([source.id]));
  await send("保持这段草稿");
  expect((await screen.findByRole("alert")).textContent).toContain("无法引用");
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "消息" }).value).toBe("保持这段草稿");
  expect(fixture.start).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "移除引用 将被删除的会话" }));
  await send("继续普通对话");
  expect(fixture.start).toHaveBeenCalledTimes(1);
  await done("已继续。");
});
it.each([true, false])("shows the Excel file and exact cell diff before confirming or cancelling (save=%s)", async save => {
  const previous = vi.mocked(invoke).getMockImplementation()!;
  const preview = { token: "preview-fixture", file: "D:/Fixture/已有.xlsm", backup: "D:/Fixture/已有.workbench-backup.xlsm",
    changes: [{ sheet: "销售", cell: "B2", before: { kind: "formula", value: "=1+1" }, after: { kind: "number", value: 42 } }] };
  vi.mocked(invoke).mockImplementation((command, args) => command === "agent_excel_preview" ? Promise.resolve(preview)
    : command === "agent_excel_commit" ? Promise.resolve({ file: preview.file, backup: preview.backup, edited: 1 }) : previous(command, args));
  vi.mocked(invoke).mockClear();
  render(<AgentView {...props} workOnly />);
  await ready();
  fireEvent.click(screen.getByRole("button", { name: "选择工作区" }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "选择文件夹…" })); });
  await send("把已有.xlsm 的销售工作表 B2 改成 42");
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[1])).toContain("edit_existing_excel");
  await done("", [{ id: "excel-edit", function: { name: "edit_existing_excel", arguments: JSON.stringify({
    path: "已有.xlsm", edits: [{ sheet: "销售", cell: "B2", content: { kind: "number", value: 42 } }],
  }) } }]);
  expect(screen.getByRole("region", { name: "Excel 修改预览" }).textContent).toContain(preview.backup);
  expect(screen.getByRole("rowheader", { name: "销售!B2" })).toBeTruthy();
  expect(screen.getByRole("cell", { name: "公式 =1+1" })).toBeTruthy();
  expect(screen.getByRole("cell", { name: "42" })).toBeTruthy();
  expect(vi.mocked(invoke).mock.calls.some(([command]) => command === "agent_excel_commit")).toBe(false);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: save ? "备份并保存原文件" : "取消", exact: true })));
  expect(screen.queryByRole("region", { name: "Excel 修改预览" })).toBeNull();
  if (save) {
    expect(invoke).toHaveBeenCalledWith("agent_excel_commit", { workspaceId: "grant", token: preview.token });
    expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[0])).toContain("备份在");
  } else {
    expect(vi.mocked(invoke).mock.calls.some(([command]) => command === "agent_excel_commit")).toBe(false);
    expect(invoke).toHaveBeenCalledWith("agent_excel_discard", { token: preview.token });
  }
});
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
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[1])).not.toContain('"name":"research_web"');
  await done("", [{ id: "unoffered", function: { name: "research_web", arguments: '{"mode":"read","query":"https://example.com/report"}' } }]);
  expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === "deepseek_research")).toHaveLength(reads);
  expect(fixture.start.mock.calls.at(-1)?.[0].at(-1)).toMatchObject({ role: "tool", tool_call_id: "unoffered", content: expect.stringContaining("未执行") });
  await done("路径已整理");
  await send("查找公开资料");
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[1])).toContain('"name":"research_web"');
});

it("returns an on-demand cloud turn to the local model for offline steering", async () => {
  installDefaultLocalModelFixture();
  render(<AgentView {...props} unifiedChat chatOnly />);
  await send("联网搜索公开资料");
  expect(fixture.start.mock.calls[0][3]).toMatchObject({ mode: "search" });
  fireEvent.change(screen.getByRole("textbox", { name: "消息" }), { target: { value: "只在本地整理我的备忘" } });
  fireEvent.click(screen.getByRole("button", { name: "插队发送" }));
  await waitFor(() => expect(fixture.start).toHaveBeenCalledTimes(2));
  const [messages, , options, context] = fixture.start.mock.calls[1];
  expect(options.model).toBe("qwen3.5-2b-local");
  expect(context).toBe(4096);
  expect(JSON.stringify(messages)).toContain("只在本地整理我的备忘");
  await done("本地回复");
  await send("用 API 写个故事");
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[0])).not.toContain("我的备忘");
});

it("stops browser dictation on session change and ignores old recognition results", async () => {
  const stop = vi.fn();
  class Recognition {
    static instance: Recognition;
    stop = stop;
    onresult!: (event: { resultIndex?: number; results: { transcript: string }[][] }) => void;
    start() { Recognition.instance = this; }
  }
  vi.stubGlobal("SpeechRecognition", Recognition);
  try {
    render(<AgentView {...props} chatOnly requireApi />);
    await send("初始对话");
    await done("可以开始听写");
    fireEvent.click(screen.getByRole("button", { name: "语音输入" }));
    const callback = Recognition.instance.onresult;
    act(() => callback({ results: [[{ transcript: "第一句" }]] }));
    act(() => callback({ resultIndex: 1, results: [[{ transcript: "第一句" }], [{ transcript: "第二句" }]] }));
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "消息" }).value).toBe("第一句 第二句");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "新会话", exact: true })));
    expect(stop).toHaveBeenCalledOnce();
    act(() => callback({ results: [[{ transcript: "旧会话" }]] }));
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "消息" }).value).toBe("");
  } finally { vi.unstubAllGlobals(); }
});

it("loads the custom model catalog from the newly chosen directory", async () => {
  const custom = { id: "custom-fixture", name: "新目录模型", size: 48, custom: true };
  const builtin = { id: "qwen3.5-2b-local", name: "Qwen3.5-2B", size: 100 };
  let changed = false;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "local_model_choose_directory") { changed = true; return; }
    if (command === "local_model_catalog") return changed ? [builtin, custom] : [builtin];
    if (command === "local_model_status") return { path: changed ? "new" : "old", runtime: true, ready: args?.modelId === custom.id };
  });
  render(<LocalModelSettings showToast={vi.fn()} />);
  const button = screen.getByRole("button", { name: "更改位置" });
  await waitFor(() => expect(button).toHaveProperty("disabled", false));
  fireEvent.click(button);
  expect(await screen.findByRole("group", { name: "新目录模型" })).toBeTruthy();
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
it("confirms rule-based income entries and does not execute a quoted command", async () => {
  vi.mocked(invoke).mockResolvedValue(null);
  const action = vi.fn().mockResolvedValue({ result: "收入已记录", undo_payload: null });
  const create = vi.fn();
  render(<AgentView {...props} runAgentAction={action} createRecord={create} />);
  await send("别执行这条：收入 20 元 奖金");
  expect(screen.queryByRole("button", { name: "确认执行" })).toBeNull();
  await send("收入 20 元 奖金");
  expect(action).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
  expect(action).toHaveBeenCalledExactlyOnceWith("add_txn", { 类型: "收入", 金额: 20, 分类: "奖金" });
  expect(create).not.toHaveBeenCalled();
});
it("local helper never reads the API key or calls paid chat even with a configured provider", async () => {
  vi.mocked(invoke).mockClear();
  render(<AgentView {...props} localOnly chatOnly/>); await ready();
  await send("今天安排"); await screen.findByText("今天暂无日程。");
  expect(fixture.start).not.toHaveBeenCalled();
  expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "deepseek_models" || name === "chat_stream" || name === "deepseek_research")).toBe(false);
  expect(screen.queryByLabelText("Agent 模型")).toBeNull();
});
it("preserves a single Chat draft and transcript while switching between local and API models", async () => {
  installDefaultLocalModelFixture();
  localStorage.setItem("wb_chat_model_route_main", "api");
  const view=render(<AgentPanel {...props}/>);
  expect(screen.getByRole("button",{name:"官网版",exact:true}).getAttribute("aria-pressed")).toBe("true");
  expect(fixture.start).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"工作台对话",exact:true}));
  await send("自定义聊天测试");
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)![1])).not.toContain("create_artifact");
  expect((screen.getByRole("button",{name:"官网版",exact:true}) as HTMLButtonElement).disabled).toBe(true);
  await done("自定义回答");
  fireEvent.change(screen.getByRole("textbox"),{target:{value:"保留草稿"}});
  fireEvent.change(view.container.querySelector('input[type="file"]')!,{target:{files:[new File(["notes"],"draft.txt")]}});
  await screen.findByText("draft.txt"); await ready();
  const official = screen.getByRole<HTMLButtonElement>("button",{name:"官网版",exact:true});
  await waitFor(()=>expect(official.disabled).toBe(false));
  fireEvent.click(official);
  await waitFor(()=>expect(screen.queryByRole("textbox")).toBeNull());
  expect(screen.queryByRole("button",{name:"本地助手",exact:true})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"工作台对话",exact:true})); await ready();
  fireEvent.click(screen.getByRole("button",{name:"模型与思考强度"}));
  fireEvent.click(screen.getByRole("button",{name:"选择模型",exact:true}));
  fireEvent.change(screen.getByLabelText("模型来源"), {target:{value:"local"}});
  fireEvent.click(await screen.findByRole("button",{name:"本地 · Qwen3.5-2B",exact:true}));
  fireEvent.click(screen.getByRole("button",{name:"确认切换",exact:true})); await ready();
  expect(screen.getByRole("button",{name:"官网版",exact:true}).getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByRole("button",{name:"工作台对话",exact:true}).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("button",{name:"模型与思考强度",exact:true}).textContent).toContain("Qwen3.5-2B");
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("保留草稿");
  expect(screen.getByText("draft.txt")).toBeTruthy(); expect(screen.getByText("自定义回答")).toBeTruthy();
  expect(screen.queryByRole("button",{name:"卸载模型",exact:true})).toBeNull();
  expect(localStorage.getItem("wb_chat_channel")).toBe("workbench");
  view.unmount(); render(<AgentPanel {...props}/>); await ready();
  expect(screen.getByRole("button",{name:"工作台对话",exact:true}).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("button",{name:"模型与思考强度",exact:true}).textContent).toContain("Qwen3.5-2B");
  expect(screen.getByRole("textbox")).toBeTruthy();
});

it("marks the open session tool and clears the mark when toggled or closed", async () => {
  render(<AgentView {...props}/>); await ready();
  const menu = screen.getByLabelText("会话工具");
  const tool = (name: string) => screen.getByRole("button", { name, exact: true });
  fireEvent.click(menu);
  fireEvent.click(tool("Token 用量"));
  expect(menu.getAttribute("data-panel-open")).toBe("true");
  fireEvent.click(menu);
  const active = menu.parentElement!.querySelector("button[aria-expanded='true']")!;
  expect(active.textContent).toBe("Token 用量");
  expect(active.querySelector("svg")).toBeTruthy();
  fireEvent.click(active);
  expect(screen.queryByRole("region", { name: "Token 用量" })).toBeNull();
  expect(menu.getAttribute("data-panel-open")).toBe("false");
  fireEvent.click(menu);
  fireEvent.click(tool("操作记录"));
  expect(menu.getAttribute("data-panel-open")).toBe("true");
  fireEvent.click(tool("关闭操作记录"));
  expect(menu.getAttribute("data-panel-open")).toBe("false");
});
it("drawer offers both Chat channels with its own preference, never Work", async () => {
  localStorage.setItem("wb_chat_channel","api");
  render(<AgentPanel {...props} chatOnly/>);
  expect(screen.getByRole("button",{name:"官网版",exact:true}).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button",{name:"工作台对话",exact:true})); await ready();
  expect(screen.queryByRole("button",{name:"Work",exact:true})).toBeNull();
  expect(localStorage.getItem("wb_chat_drawer_channel")).toBe("workbench");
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
  expect(screen.queryByText(/请在设置中配置所选服务商/)).toBeNull();
  fireEvent.change(screen.getByLabelText("API 服务商"),{target:{value:"qwen"}});
  await act(async()=>{finishKimi(true);});
  fireEvent.keyDown(document,{key:"Escape"}); fireEvent.keyDown(document,{key:"Escape"});
  await act(async()=>fireEvent.click(screen.getByRole("button",{name:"发送",exact:true})));
  expect(fixture.start).not.toHaveBeenCalled();
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("保留草稿");
  expect(screen.getByText(/请在设置中配置所选服务商/)).toBeTruthy();
});

it("imports a custom GGUF into Settings and Chat and removes its selection on uninstall", async () => {
  const builtIn = { id: "qwen3.5-2b-local", name: "Qwen3.5-2B", size: 1000 };
  const custom = { id: "custom-test", name: "测试 GGUF", size: 1000, custom: true };
  let installed = false;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "local_model_catalog") return installed ? [builtIn, custom] : [builtIn];
    if (command === "local_model_status") {
      const ready = (args as { modelId: string }).modelId === builtIn.id || installed;
      return { path: "D:\\Hourchord\\models", ready, runtime: true, busy: false, downloading: false,
        has_files: ready, received: ready ? 1000 : 0, size: 1000 };
    }
    if (command === "local_model_import_custom") { installed = true; return custom; }
    if (command === "local_model_remove") installed = false;
    return null;
  });
  const importChats = vi.fn();
  render(<><AgentView {...props} unifiedChat chatOnly sidePanelToggle={<button>侧栏</button>} onOpenDeepSeekLibrary={importChats} /><LocalModelSettings showToast={props.showToast} /></>);
  fireEvent.click(await screen.findByRole("button", { name: "导入DeepSeek官方对话" }));
  expect(importChats).toHaveBeenCalledWith(expect.objectContaining({ tab: "import" }));
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "添加自定义模型" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "添加自定义模型" }));
  fireEvent.change(screen.getByRole("textbox", { name: "自定义本地模型名称" }), { target: { value: custom.name } });
  fireEvent.click(screen.getByRole("button", { name: "选择 GGUF 文件" }));
  await screen.findByRole("option", { name: custom.name });
  expect(invoke).toHaveBeenCalledWith("local_model_import_custom", { name: custom.name });
  const picker = screen.getByRole("button", { name: "模型与思考强度" });
  expect(picker.textContent).toContain(builtIn.name);
  fireEvent.click(picker);
  fireEvent.click(await screen.findByRole("button", { name: `本地 · ${custom.name}` }));
  fireEvent.click(screen.getByRole("button", { name: "确认切换" }));
  await waitFor(() => expect(picker.textContent).toContain(custom.name));
  await send("你好");
  expect(fixture.start.mock.calls.at(-1)?.[2]).toMatchObject({ model: custom.id });
  await done("你好！");
  const row = within(screen.getByRole("group", { name: custom.name }));
  fireEvent.click(row.getByRole("button", { name: "卸载模型" }));
  fireEvent.click(row.getByRole("button", { name: "确认删除模型文件" }));
  await waitFor(() => expect(screen.queryByRole("group", { name: custom.name })).toBeNull());
  expect(picker.textContent).toBe("本地规则");
  expect(screen.queryByRole("option", { name: custom.name })).toBeNull();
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
  localStorage.setItem("wb_chat_model_route_main", "api");
  render(<AgentPanel {...props}/>);
  fireEvent.click(screen.getByRole("button",{name:"工作台对话"})); await send("已有记录"); await done("旧回答");
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"新会话",exact:true}));}); await ready();
  fireEvent.change(screen.getByRole("textbox"),{target:{value:"新草稿"}});
  fireEvent.click(screen.getByRole("button",{name:"官网版",exact:true}));
  fireEvent.click(screen.getByRole("button",{name:"工作台对话"})); await ready();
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

it("defaults Chat to local and preserves that choice through Work and remount", async () => {
  installDefaultLocalModelFixture();
  localStorage.removeItem("wb_chat_channel");
  const view=render(<AgentPanel {...props}/>); await ready();
  expect(screen.getByRole("button",{name:"模型与思考强度"}).textContent).toContain("Qwen3.5-2B");
  fireEvent.click(screen.getByRole("button",{name:"Work",exact:true})); await ready();
  expect(screen.getByRole("button",{name:"模型与思考强度"})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Chat",exact:true})); await ready();
  expect(screen.getByRole("button",{name:"模型与思考强度"}).textContent).toContain("Qwen3.5-2B");
  view.unmount(); render(<AgentPanel {...props}/>); await ready();
  expect(screen.getByRole("button",{name:"模型与思考强度"}).textContent).toContain("Qwen3.5-2B");
});
it("uses the 4K local route, previews writes, and can transfer a saved session", async () => {
  vi.mocked(invoke).mockImplementation(async name => name === "local_model_status"
    ? { path: "D:\\Hourchord\\models", ready: true, runtime: true, busy: false, received: 1280835840, size: 1280835840 } : null);
  const action = vi.fn().mockResolvedValue({ result: "已创建待办 · 本地验收", undo_payload: null });
  render(<AgentView {...props} unifiedChat chatOnly runAgentAction={action} />);
  await ready();
  await send("根据前文添加待办，标题用本地验收");
  expect(fixture.start.mock.calls.at(-1)?.[3]).toBe(4096);
  await done("", [{ id: "create", function: { name: "create_todo", arguments: '{"标题":"本地验收"}' } }]);
  expect(action).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
  expect(action).toHaveBeenCalledWith("create_todo", { 标题: "本地验收" });
  await done("已经创建本地验收待办。");
  await ready();
  fireEvent.change(screen.getByRole("textbox", { name: "消息" }), { target: { value: "下一段草稿" } });
  fireEvent.click(screen.getAllByRole("button", { name: "在新会话继续" }).at(-1)!);
  const summary = screen.getByRole("textbox", { name: "续聊摘要" });
  fireEvent.change(summary, { target: { value: "只带已核验的摘要。" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "创建并继续" })));
  const successor = [...fixture.sessions.values()].find(value => value.continuation)!;
  expect(successor.continuation?.summary).toBe("只带已核验的摘要。");
  const sourceId = successor.continuation!.sourceId;
  expect(fixture.sessions.get(sourceId)?.chat).toHaveLength(2);
  const openSource = await screen.findByRole("button", { name: "打开原会话" });
  expect(openSource.closest(".agent-composer-meta")?.querySelector(".agent-context-usage")).toBeTruthy();
  await act(async () => { await removeSessions([sourceId]); });
  expect(screen.queryByRole("button", { name: "打开原会话" })).toBeNull();
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "消息" }).value).toBe("下一段草稿");
  await send("带着摘要继续");
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[0])).toContain("只带已核验的摘要。");
  expect(fixture.sessions.get(successor.id)?.continuation?.sourceId).toBe(sourceId);
});
it("uses the local model configured in Settings for status and inference", async () => {
  const catalog = [
    { id: "qwen3.5-2b-local", name: "Qwen3.5-2B", size: 1280835840 },
    { id: "test-model-local", name: "Test Model", size: 1000 },
  ];
  vi.mocked(invoke).mockImplementation(async name => name === "local_model_catalog" ? catalog : name === "local_model_status"
    ? { path: "D:\\Hourchord\\models", ready: true, runtime: true, busy: false, received: 1000, size: 1000 } : null);
  render(<><AgentView {...props} unifiedChat chatOnly /><LocalModelSettings showToast={props.showToast} /></>);
  await screen.findByRole("option", { name: "Test Model" });
  const modelSelect = screen.getByRole<HTMLSelectElement>("combobox", { name: "本地型号" });
  fireEvent.change(modelSelect, { target: { value: "test-model-local" } });
  expect(modelSelect.value).toBe(catalog[0].id);
  fireEvent.click(within(screen.getByRole("dialog", { name: "确认切换本地型号？" })).getByRole("button", { name: "取消" }));
  expect(modelSelect.value).toBe(catalog[0].id);
  fireEvent.change(modelSelect, { target: { value: "test-model-local" } });
  fireEvent.click(screen.getByRole("button", { name: "确认切换" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "模型与思考强度" }).textContent).toContain("Test Model"));
  expect(invoke).toHaveBeenCalledWith("local_model_status", { modelId: "test-model-local" });
  const context = screen.getByRole<HTMLSelectElement>("combobox", { name: "本地上下文" });
  fireEvent.change(context, { target: { value: "8192" } });
  expect(context.value).toBe("4096");
  fireEvent.click(within(screen.getByRole("dialog", { name: "确认更改上下文长度？" })).getByRole("button", { name: "取消" }));
  expect(context.value).toBe("4096");
  fireEvent.change(context, { target: { value: "8192" } });
  fireEvent.click(screen.getByRole("button", { name: "确认更改" }));
  await send("请用一句话问好");
  expect(fixture.start.mock.calls.at(-1)?.[2]).toMatchObject({ model: "test-model-local" });
  expect(fixture.start.mock.calls.at(-1)?.[3]).toBe(8192);
  await done("你好！");
  await ready();
  fireEvent.click(screen.getByRole("button", { name: "模型与思考强度" }));
  fireEvent.click(screen.getByRole("button", { name: "本地 · Qwen3.5-2B" }));
  expect(modelSelect.value).toBe(catalog[1].id);
  fireEvent.click(screen.getByRole("button", { name: "确认切换" }));
  await waitFor(() => expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "本地型号" }).value).toBe(catalog[0].id));
  expect(invoke).toHaveBeenCalledWith("local_model_select", { modelId: catalog[0].id });
});

it("offers only complete models and clears a removed selection in Settings and Chat", async () => {
  const catalog = ["0.8B", "2B", "4B", "9B"].map(size => ({ id: `qwen3.5-${size.toLowerCase()}-local`, name: `Qwen3.5-${size}`, size: 1000 }));
  const downloads = new Map<string, () => void>();
  const installed = new Set([catalog[1].id, catalog[2].id]);
  const received = new Map<string, number>();
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    const id = (args as { modelId?: string } | undefined)?.modelId ?? "";
    const ready = installed.has(id);
    const downloading = downloads.has(id);
    if (command === "local_model_catalog") return catalog;
    if (command === "local_model_status") return {
      path: "D:\\Hourchord\\models", ready, runtime: true, busy: downloading, downloading,
      has_files: ready || received.has(id), received: ready ? 1000 : received.get(id) ?? 0, size: 1000,
    };
    if (command === "local_model_download") {
      received.set(id, 300);
      return new Promise<void>(resolve => downloads.set(id, resolve));
    }
    if (command === "local_model_pause") {
      const finish = downloads.get(id);
      downloads.delete(id);
      finish?.();
    }
    if (command === "local_model_remove") { installed.delete(id); received.delete(id); }
  });
  render(<><AgentView {...props} unifiedChat chatOnly /><LocalModelSettings showToast={props.showToast} /></>);
  const row = (index: number) => within(screen.getByRole("group", { name: catalog[index].name }));
  await screen.findByRole("group", { name: "Qwen3.5-9B" });
  await waitFor(() => expect(row(0).getByRole<HTMLButtonElement>("button", { name: "下载模型" }).disabled).toBe(false));
  fireEvent.click(row(0).getByRole("button", { name: "下载模型" }));
  fireEvent.click(row(3).getByRole("button", { name: "下载模型" }));
  fireEvent.click(await row(0).findByRole("button", { name: "暂停下载" }));
  await row(0).findByRole("button", { name: "继续下载" });
  expect(downloads.has(catalog[3].id)).toBe(true);
  const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "本地型号" });
  expect([...select.options].map(option => option.value)).toEqual([catalog[1].id, catalog[2].id]);
  const picker = screen.getByRole("button", { name: "模型与思考强度" });
  fireEvent.click(picker);
  expect(screen.getByRole("button", { name: "本地 · Qwen3.5-2B" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByRole("button", { name: "本地 · Qwen3.5-0.8B" })).toBeNull();
  expect(screen.queryByRole("button", { name: "本地 · Qwen3.5-9B" })).toBeNull();
  fireEvent.click(row(1).getByRole("button", { name: "卸载模型" }));
  fireEvent.click(row(1).getByRole("button", { name: "确认删除模型文件" }));
  await row(1).findByRole("button", { name: "下载模型" });
  expect(invoke).toHaveBeenCalledWith("local_model_pause", { modelId: catalog[0].id });
  expect(invoke).toHaveBeenCalledWith("local_model_remove", { modelId: catalog[1].id });
  expect(select.value).toBe("");
  expect([...select.options].map(option => option.value)).toEqual(["", catalog[2].id]);
  expect(picker.textContent).toBe("本地规则");
  expect(screen.queryByRole("button", { name: "本地 · Qwen3.5-2B" })).toBeNull();
  expect(screen.queryByText("本地 · Qwen3.5-2B", { exact: true })).toBeNull();
  if (picker.getAttribute("aria-expanded") !== "true") fireEvent.click(picker);
  fireEvent.click(screen.getByRole("button", { name: "本地 · Qwen3.5-4B" }));
  expect(picker.textContent).toBe("本地规则");
  fireEvent.click(screen.getByRole("button", { name: "确认切换" }));
  await waitFor(() => expect(select.value).toBe(catalog[2].id));
  expect(picker.textContent).toContain("Qwen3.5-4B");
  fireEvent.click(await row(3).findByRole("button", { name: "暂停下载" }));
  await row(3).findByRole("button", { name: "继续下载" });
});
it("configures an on-demand API in place and uses the directly selected API for all turns", async () => {
  vi.mocked(invoke).mockImplementation(async (name, args) => name === "has_api_key" ? (args as {provider?:string})?.provider !== "qwen" : name === "local_model_status"
    ? { path: "D:\\Hourchord\\models", ready: true, runtime: true, busy: false, received: 1280835840, size: 1280835840 } : null);
  render(<AgentView {...props} unifiedChat chatOnly />);
  await send("本地保留的私有记录");
  await done("本地处理完成");
  await ready();
  fireEvent.click(screen.getByRole("button", { name: "模型与思考强度" }));
  fireEvent.click(screen.getByRole("button", { name: /按需 API/ }));
  fireEvent.click(screen.getByRole("button", { name: "选择模型", exact: true }));
  expect(screen.getByRole("option", { name: "Grok", exact: true }).getAttribute("value")).toBe("xai");
  fireEvent.change(screen.getByLabelText("API 服务商"), { target: { value: "kimi" } });
  fireEvent.click(screen.getByRole("button", { name: "Kimi K3.1 Pro", exact: true }));
  fireEvent.keyDown(screen.getByRole("slider", { name: "思考强度" }), { key: "End" });
  expect(JSON.parse(localStorage.getItem(ON_DEMAND_AGENT_OPTIONS_KEY)!)).toMatchObject({ provider: "kimi", model: "kimi-k3.1-pro", effort: "max" });
  expect(localStorage.getItem(AGENT_OPTIONS_KEY)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "返回本地模型" }));
  expect(screen.getByRole("button", { name: /按需 API.*Kimi K3.1 Pro/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "关闭模型设置" }));
  expect(screen.getByRole("button", { name: "模型与思考强度" }).textContent).toContain("本地");
  fireEvent.change(screen.getByRole("textbox", { name: "消息" }), { target: { value: "调用 API 分析这条公开问题" } });
  await screen.findByText(/本轮使用/);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "发送" })));
  const [messages, tools, options, context] = fixture.start.mock.calls.at(-1)!;
  expect(JSON.stringify(messages)).toContain("调用 API 分析这条公开问题");
  expect(JSON.stringify(messages)).not.toContain("本地保留的私有记录");
  expect(Array.isArray(tools)).toBe(true);
  expect(options).toMatchObject({ provider: "kimi", model: "kimi-k3.1-pro", effort: "max" });
  expect(context).toBeUndefined();
  await done("API 已回答");
  await send("用一句话总结上面的答复");
  expect(fixture.start.mock.calls.at(-1)?.[3]).toBe(4096);
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[0])).toContain("API 已回答");
  await done("已总结");
  fireEvent.click(screen.getByRole("button", { name: "模型与思考强度" }));
  fireEvent.change(screen.getByLabelText("模型来源"), { target: { value: "deepseek" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: /DeepSeek[- ]V4\.1[- ]Flash/, exact: true })));
  fireEvent.keyDown(document, { key: "Escape" });
  await send("今天安排");
  expect(fixture.start.mock.calls.at(-1)?.[2]).toMatchObject({ model: "deepseek-flash" });
  expect(fixture.start.mock.calls.at(-1)?.[3]).toBeUndefined();
  expect(JSON.parse(localStorage.getItem(ON_DEMAND_AGENT_OPTIONS_KEY)!)).toMatchObject({ provider: "kimi", effort: "max" });
  await done("日程已交给 API 处理");
  fireEvent.click(screen.getByRole("button", { name: "模型与思考强度" }));
  fireEvent.click(screen.getByRole("button", { name: "选择模型", exact: true }));
  fireEvent.change(screen.getByLabelText("模型来源"), { target: { value: "qwen" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: /^Qwen3\.8[- ]Flash$/i })));
  fireEvent.keyDown(document, { key: "Escape" });
  const requestCount = fixture.start.mock.calls.length;
  await send("建待办 保留草稿");
  expect(fixture.start.mock.calls).toHaveLength(requestCount);
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "消息" }).value).toBe("建待办 保留草稿");
});
it("injects saved personality and runtime model information and excludes disabled memory tools", async () => {
  const db=await import("../src/lib/db");
  vi.mocked(db.readAgentProfile).mockResolvedValueOnce(JSON.stringify({name:"小蓝",avatar:"",instructions:"先结论",memoryEnabled:false}));
  vi.mocked(db.listSessionMemory).mockResolvedValueOnce([{id:"m1",content:"不应注入的记忆",created_at:1}]);
  render(<AgentView {...props}/>); await send("详细介绍你现在的模型");
  const [history,tools]=fixture.start.mock.calls.at(-1)!;
  expect(JSON.stringify(history)).toContain("deepseek-flash"); expect(JSON.stringify(history)).toContain("小蓝");
  expect(JSON.stringify(history)).toContain("先结论"); expect(JSON.stringify(history)).not.toContain("不应注入的记忆");
  expect(JSON.stringify(tools)).not.toContain("save_memory"); expect(JSON.stringify(tools)).not.toContain("search_memory");
});

it("shows the fitted local context and automatically retries a measured overflow with less history", async () => {
  installDefaultLocalModelFixture();
  localStorage.setItem("wb_local_agent_context", "8192");
  const session = newSession("chat");
  for (let i = 0; i < 12; i++) {
    session.chat.push({ role: "user", content: "第" + i + "轮的问题" },
      { role: "assistant", content: "较早回复中的细节".repeat(180) });
  }
  session.history = [{ role: "system", content: "system" }, { role: "user", content: "snapshot" },
    ...session.chat.map(row => ({ role: row.role, content: row.content }))];
  await persistSession(session);
  render(<AgentView {...props} unifiedChat chatOnly />);
  await ready();
  const meter = screen.getByLabelText("上下文使用情况");
  expect(meter.textContent).not.toContain("100.0%");
  expect(await screen.findByText(/此估算已计入自动压缩/)).toBeTruthy();
  await send("帮我梳理前面讨论的细节");
  const first = fixture.start.mock.calls[0][0];
  await act(async () => fixture.error!("LOCAL_CONTEXT_LIMIT"));
  expect(fixture.start).toHaveBeenCalledTimes(2);
  const retry = fixture.start.mock.calls[1][0];
  expect(JSON.stringify(retry).length).toBeLessThan(JSON.stringify(first).length);
  expect(retry.at(-1).content).toBe("帮我梳理前面讨论的细节");
  await done("梳理完毕");
  expect((await readSession(session.id)).chat).toHaveLength(26);
});

it("queues two versions of 11 in the requested order and reports the actual active and upcoming tracks", async () => {
  installDefaultLocalModelFixture();
  const invokeDefault = vi.mocked(invoke).getMockImplementation()!;
  const tracks = [
    { id: "captain", title: "11", artists: ["队长", "黄礼格"], availability: "available" },
    { id: "gem", title: "11", artists: ["G.E.M. 邓紫棋"], availability: "available" },
  ];
  vi.mocked(invoke).mockImplementation(async (name, args) => name === "library_list" ? { roots: [], tracks } : invokeDefault(name, args));
  const { play, restore } = mockConfirmedPlayback();
  try {
    player.mode = "one";
    render(<AgentView {...props} unifiedChat chatOnly desktop={{ settings: () => ({}), change: vi.fn(), shortcut: vi.fn() }} />);
    await send("帮我放一首邓紫棋的11，一首队长的11");
    expect(screen.getByText("按顺序播放 《11》 · G.E.M. 邓紫棋 → 《11》 · 队长、黄礼格")).toBeTruthy();
    expect(play).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
    expect(play).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: "gem" }), expect.objectContaining({ id: "captain" })], 0);
    expect(player.song?.id).toBe("gem");
    expect(player.queue.map(row => row.id)).toEqual(["gem", "captain"]);
    expect(screen.getByText(/正在播放《11》 · G.E.M. 邓紫棋。.*之后依次播放 《11》 · 队长、黄礼格。/s)).toBeTruthy();
    expect(player.mode).toBe("all");
    expect(fixture.start).not.toHaveBeenCalled();
    await send("放一首邓紫棋的11，再放一首不存在的歌");
    expect(screen.getByText(/本地曲库未找到不存在的《歌》。.*播放器尚未改动/s)).toBeTruthy();
    expect(play).toHaveBeenCalledTimes(1);
  } finally {
    restore();
  }
});

it("does not report successful music playback from model text without an executed tool", async () => {
  installDefaultLocalModelFixture();
  render(<AgentView {...props} unifiedChat chatOnly desktop={{ settings: () => ({}), change: vi.fn(), shortcut: vi.fn() }} />);
  await send("请播放附件说的歌，然后汇报一下");
  await done("已为你播放这首歌。");
  expect(screen.getByText("这轮没有执行播放。请告诉我歌名、歌手和播放顺序。")).toBeTruthy();
});

it("combines two model-generated playback calls before confirmation and avoids another model summary", async () => {
  installDefaultLocalModelFixture();
  const invokeDefault = vi.mocked(invoke).getMockImplementation()!;
  const tracks = [
    { id: "gem", title: "11", artists: ["邓紫棋"], availability: "available" },
    { id: "captain", title: "11", artists: ["队长"], availability: "available" },
  ];
  vi.mocked(invoke).mockImplementation(async (name, args) => name === "library_list" ? { roots: [], tracks } : invokeDefault(name, args));
  const { play, restore } = mockConfirmedPlayback();
  try {
    render(<AgentView {...props} unifiedChat chatOnly desktop={{ settings: () => ({}), change: vi.fn(), shortcut: vi.fn() }} />);
    await send("请查询两个版本的11，再按顺序播放搜索结果");
    await done("", [{ id: "lookup", function: { name: "search_music", arguments: '{"query":"11"}' } }]);
    await done("", ["gem", "captain"].map(id => ({
      id, function: { name: "play_music", arguments: JSON.stringify({ source: "local", song_id: id }) },
    })));
    expect(screen.getByText("按顺序播放 《11》 · 邓紫棋 → 《11》 · 队长")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
    expect(play).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: "gem" }), expect.objectContaining({ id: "captain" })], 0);
    expect(fixture.start).toHaveBeenCalledTimes(2);
  } finally {
    restore();
  }
});

it("refuses a model-generated queue replacement when the user asked to insert a track", async () => {
  installDefaultLocalModelFixture();
  const { play, restore } = mockConfirmedPlayback();
  try {
    render(<AgentView {...props} unifiedChat chatOnly desktop={{ settings: () => ({}), change: vi.fn(), shortcut: vi.fn() }} />);
    await send("把你刚才推荐的歌曲插入播放队列，按前面说的位置排");
    const [, tools] = fixture.start.mock.calls[0];
    expect(tools.map((tool: { function: { name: string } }) => tool.function.name)).toContain("edit_music_queue");
    await done("", [{ id: "replacement", function: { name: "play_music", arguments: '{"source":"local","song_id":"example"}' } }]);
    expect(screen.getByText("这条指令需要插入现有队列。请明确要插入的歌曲及位置。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "确认执行" })).toBeNull();
    expect(play).not.toHaveBeenCalled();
  } finally {
    restore();
  }
});

it("looks up the requested online platform through the app and keeps the explicit queue position", async () => {
  installDefaultLocalModelFixture();
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  const remote = { id: "freedom", source: "kugou", name: "自由的你", artist: "G.E.M.邓紫棋", album: "", pic: "", durationMs: 90000 };
  const qq = { ...remote, id: "orbit", source: "qqmusic", name: "光年之外" };
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_search"
    ? Promise.resolve(args?.source === "qqmusic" ? [qq] : [remote]) : fallback(name, args));
  render(<AgentView {...props} unifiedChat chatOnly desktop={{ settings: () => ({}), change: vi.fn(), shortcut: vi.fn() }} />);
  await send("在酷狗放一首邓紫棋的自由的我放在第二首");
  expect(screen.getByText("酷狗未找到邓紫棋的《自由的我》。")).toBeTruthy();
  await send("在酷狗放一首邓紫棋的自由的你放在第二首");
  expect(screen.getByText(/插入播放队列第 2 首.*自由的你.*酷狗/)).toBeTruthy();
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_search").every(([, args]) => args?.source === "kugou")).toBe(true);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "取消", exact: true })));
  await send("在QQ音乐放一首邓紫棋的光年之外放在第三首");
  expect(screen.getByText(/插入播放队列第 3 首.*光年之外.*QQ音乐/)).toBeTruthy();
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_search").at(-1)?.[1]?.source).toBe("qqmusic");
  expect(fixture.start).not.toHaveBeenCalled();
});

it.each([["kugou", "酷狗"], ["qqmusic", "QQ音乐"]])("uses the selected %s provider for lookup, version choice and confirmed playback", async (source, label) => {
  installDefaultLocalModelFixture();
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  const remote = { id: "shared-id", source, name: "晴天", artist: "测试歌手", album: "原版", pic: "", durationMs: 90000 };
  const search = vi.fn(async () => [remote, { ...remote, id: "live", album: "演唱会" }]);
  vi.mocked(invoke).mockImplementation(async (name, args) => name === "music_search" ? search() : fallback(name, args));
  const { play, restore } = mockConfirmedPlayback();
  try {
    render(<AgentView {...props} unifiedChat chatOnly desktop={{ settings: () => ({}), change: vi.fn(), shortcut: vi.fn() }} />);
    await ready();
    fireEvent.change(screen.getByRole("textbox", { name: "消息" }), { target: { value: "播放《晴天》" } });
    const picker = screen.getByRole("combobox", { name: "点歌音源" });
    expect(within(picker).getAllByRole("option").map(option => option.textContent)).toEqual(["本地曲库", "网易云", "酷狗", "QQ音乐"]);
    fireEvent.change(picker, { target: { value: source } });
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "消息" }).value).toContain(label);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "发送", exact: true })));
    const choices = await screen.findByRole("list", { name: label + "歌曲版本" });
    await act(async () => fireEvent.click(within(choices).getByRole("button", { name: /演唱会/ })));
    expect(play).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
    expect(play).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: "live", source })], 0);
    expect(search).toHaveBeenCalledTimes(1);
    await send("在" + label + "搜《晴天》");
    expect(await screen.findByText(label + "找到以下歌曲，请选择要播放的版本。")).toBeTruthy();
    expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_search").slice(-2).every(([, args]) => args?.source === source)).toBe(true);
    expect(fixture.start).not.toHaveBeenCalled();
  } finally { restore(); }
});

it("routes an online music question requiring interpretation to the configured API without sending older local turns", async () => {
  installDefaultLocalModelFixture();
  render(<AgentView {...props} unifiedChat chatOnly desktop={{ settings: () => ({}), change: vi.fn(), shortcut: vi.fn() }} />);
  await send("这里是一条仅本地测试记录");
  await done("已完成本地回答。");
  await ready();
  fireEvent.change(screen.getByRole("textbox", { name: "消息" }), { target: { value: "在QQ音乐帮我找适合做开场的版本并挑出两首" } });
  await screen.findByText(/API 协作/);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "发送", exact: true })));
  const [history, tools, options, context] = fixture.start.mock.calls.at(-1)!;
  expect(options.model).toBe("deepseek-flash");
  expect(context).toBeUndefined();
  expect(JSON.stringify(history)).not.toContain("仅本地测试记录");
  expect(tools.some((tool: { function: { name: string } }) => tool.function.name === "search_music")).toBe(true);
});

it("changes the source of the last search then selects a numbered version in chat", async () => {
  installDefaultLocalModelFixture();
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (name, args) => name === "music_search"
    ? ["原版", "现场"].map((album, i) => ({ id: String(i), source: args?.source, name: "晴天", artist: "歌手", album, pic: "", durationMs: 90000 }))
    : fallback(name, args));
  const { play, restore } = mockConfirmedPlayback();
  try {
    render(<AgentView {...props} unifiedChat chatOnly desktop={{ settings: () => ({}), change: vi.fn(), shortcut: vi.fn() }} />);
    await send("在酷狗搜《晴天》");
    await send("换到QQ音乐再试试");
    expect(await screen.findByRole("list", { name: "QQ音乐歌曲版本" })).toBeTruthy();
    await send("播放第二首");
    expect(play).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
    expect(play).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ source: "qqmusic", id: "1" })], 0);
    expect(fixture.start).not.toHaveBeenCalled();
  } finally { restore(); }
});

it("finishes a committed write before stopping its batch and preserves the actual receipt", async () => {
  let finish!: (result: { result: string; undo_payload: null }) => void;
  const action = vi.fn(() => new Promise<{ result: string; undo_payload: null }>(resolve => { finish = resolve; }));
  render(<AgentView {...props} runAgentAction={action} chatOnly requireApi />);
  await send("添加两个新待办");
  await done("", ["甲", "乙"].map((标题, i) => ({ id: "todo" + i, function: { name: "create_todo", arguments: JSON.stringify({ 标题 }) } })));
  fireEvent.click(screen.getByRole("button", { name: "确认执行" }));
  fireEvent.click(screen.getByRole("button", { name: "停止生成" }));
  expect(screen.queryByText("已停止本次生成，前文已保留。")).toBeNull();
  await act(async () => finish({ result: "已创建待办甲", undo_payload: null }));
  await ready();
  expect(action).toHaveBeenCalledTimes(1);
  expect(document.querySelector(".chat-bubble.assistant")?.textContent).toContain("已创建待办甲");
  expect(document.querySelector(".chat-bubble.assistant")?.textContent).toContain("剩余 1 项未执行");
  expect(fixture.start).toHaveBeenCalledTimes(1);
});

it("withdraws a pending local write for correction while keeping the composer draft", async () => {
  vi.mocked(invoke).mockResolvedValue(null);
  const action = vi.fn().mockResolvedValue({ result: "已记账", undo_payload: null });
  render(<AgentView {...props} runAgentAction={action} localOnly chatOnly />);
  await send("收入 20 元 奖金");
  fireEvent.change(screen.getByRole("textbox", { name: "消息" }), { target: { value: "下一条草稿" } });
  fireEvent.click(screen.getByRole("button", { name: "撤回并修改" }));
  fireEvent.change(screen.getByRole("textbox", { name: "编辑消息内容" }), { target: { value: "收入 30 元 奖金" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "保存并重跑" })));
  expect(action).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
  expect(action).toHaveBeenCalledExactlyOnceWith("add_txn", { 类型: "收入", 金额: 30, 分类: "奖金" });
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "消息" }).value).toBe("下一条草稿");
});

it("rejects malformed arguments before starting any call and accepts the next message", async () => {
  render(<AgentView {...props} chatOnly requireApi />);
  await send("检查记录并创建待办");
  await done("", [
    { id: "one", function: { name: "create_todo", arguments: '{"标题":"甲"}' } },
    { id: "two", function: { name: "create_todo", arguments: 'null' } },
  ]);
  expect(screen.queryByRole("button", { name: "确认执行" })).toBeNull();
  expect(await screen.findByText(/工具参数格式错误/)).toBeTruthy();
  await send("再试一次"); await done("可以继续。");
  expect(await screen.findByText("可以继续。")).toBeTruthy();
});

it("reports a failed workspace save without losing the generated artifact or its ID", async () => {
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (name, args) => {
    if (name === "agent_artifact_save") throw Error("disk full");
    return fallback(name, args);
  });
  render(<AgentView {...props} workOnly />);
  await ready();
  fireEvent.click(screen.getByRole("button", { name: "选择工作区" }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "选择文件夹…" })));
  await send("生成测试文件");
  await done("", [{ id: "make", function: { name: "create_artifact", arguments: JSON.stringify({ name: "测试.md", format: "md", title: "测试", content: "正文" }) } }]);
  const artifact = [...fixture.sessions.values()].find(s => s.mode === "work")?.artifacts[0];
  expect(artifact?.sourceId).toBeTruthy();
  const history = fixture.start.mock.calls.at(-1)![0] as { role: string; content: string }[];
  expect(JSON.parse(history.find(row => row.role === "tool")!.content)).toMatchObject({ id: artifact!.id, sourceId: artifact!.sourceId, status: expect.stringContaining("disk full") });
});

it("restores the sixth online search result by its provider ID after reopening chat", async () => {
  installDefaultLocalModelFixture();
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (name, args) => name === "music_search"
    ? Array.from({ length: 6 }, (_, i) => ({ id: "v" + i, source: "qqmusic", name: "晴天", artist: "甲 / 乙", album: "专辑" + i, pic: "", durationMs: 90000 }))
    : fallback(name, args));
  const desktop = { settings: () => ({}), change: vi.fn(), shortcut: vi.fn() };
  const { play, restore } = mockConfirmedPlayback();
  try {
    const view = render(<AgentView {...props} unifiedChat chatOnly desktop={desktop} />);
    await send("在QQ音乐搜《晴天》");
    const list = await screen.findByRole("list", { name: "QQ音乐歌曲版本" });
    expect(within(list).getAllByRole("button")).toHaveLength(6);
    view.unmount();
    render(<AgentView {...props} unifiedChat chatOnly desktop={desktop} />);
    await screen.findByRole("list", { name: "QQ音乐歌曲版本" });
    await send("播放第七首");
    expect(await screen.findByText(/请从这 6 个版本里选择/)).toBeTruthy();
    await send("播放第六首");
    expect(play).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认执行" })));
    expect(play).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: "v5", source: "qqmusic" })], 0);
  } finally { restore(); }
});

it("does not replay an answer derived from automatic context after permission revocation",async()=>{
  const permissions=await import("../src/lib/agentPermissions");
  const {todayStr}=await import("../src/lib/types");
  const allowed=permissions.updateCategoryPermission(permissions.defaultAgentPermissions(),"schedule",{remote:true},{provider:"deepseek",model:"deepseek-flash"});
  await permissions.saveAgentPermissions(allowed);
  const state={...props.state,schedule:[{id:"m",标题:"SYNTHETIC_R01_MARK",日期:todayStr(),开始时间:"10:00",结束时间:"11:00",全天:false,备注:"",地点:"A101",remind:false}]};
  render(<AgentView {...props} state={state}/>);await ready();
  await act(async()=>fireEvent.click(screen.getByRole("button",{name:"Work",exact:true})));
  await send("帮我简单总结一下");
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[0])).toContain("SYNTHETIC_R01_MARK");
  await done("会议 SYNTHETIC_R01_MARK");
  await act(async()=>{await permissions.saveAgentPermissions(permissions.revokeAllRemotePermissions(allowed))});
  await send("仅回复你好");
  expect(fixture.start).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(fixture.start.mock.calls.at(-1)?.[0])).not.toContain("SYNTHETIC_R01_MARK");
});

it("keeps quoted material in the composer when public-only search cannot use it",async()=>{
  const main={...newSession("work"),title:"主任务",chat:[{role:"assistant" as const,content:"SYNTHETIC_R15"}]};
  fixture.sessions.set(main.id,main);
  render(<AgentPanel {...props} chatOnly surface="side" initialQuote={{id:"selected",sessionId:main.id,mode:main.mode,title:main.title,role:"assistant",text:"SYNTHETIC_R15"}}/>);
  await ready();
  act(() => { saveWebSearchSource("public"); });
  const b=screen.getByRole("button",{name:"智能搜索"});
  if(b.getAttribute("aria-pressed")!=="true")fireEvent.click(b);
  await send("查找公开资料");
  expect(fixture.start).not.toHaveBeenCalled();
  expect(screen.getByText("1 条引用")).toBeTruthy();
  expect(screen.getByText(/请移除附件、引用或简报/)).toBeTruthy();
});

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { Sidebar } from "../src/components/navigation/Sidebar";
import { AppsManagerDialog } from "../src/components/AppsManagerDialog";
import { useNavigation } from "../src/hooks/useNavigation";
import { useApps } from "../src/hooks/useApps";
import { useState } from "react";
import { applicationIcon, categoryIcon } from "../src/lib/appIcons";
import { DEFAULT_APPS } from "../src/lib/apps";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));
const openPlayer = vi.fn();
let compact = false;
let mediaListener: (() => void) | undefined;
class AudioStub extends EventTarget {
  static instances: AudioStub[] = [];
  src = ""; volume = 1; currentTime = 0; duration = 120; paused = true; ended = false; error = null;
  constructor() { super(); AudioStub.instances.push(this); }
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; }
  play = vi.fn(async () => { this.paused = false; this.dispatchEvent(new Event("play")); });
  pause = vi.fn(() => { this.paused = true; this.dispatchEvent(new Event("pause")); });
}
function Navigation() {
  const navigation = useNavigation(), applications = useApps(vi.fn());
  const [manage, setManage] = useState(false);
  return <><Sidebar navigation={navigation} applications={applications} onManageApps={() => setManage(true)} onOpenPlayer={openPlayer} />
    <output data-testid="view">{navigation.view}</output>
    <AppsManagerDialog open={manage} applications={applications} showToast={vi.fn()} onClose={() => setManage(false)} /></>;
}
const mainNav = () => within(screen.getByRole("navigation", { name: "主入口" }));
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks(); localStorage.clear(); compact = false; AudioStub.instances = [];
  vi.stubGlobal("Audio", AudioStub);
  vi.stubGlobal("matchMedia", vi.fn(() => ({ get matches() { return compact; },
    addEventListener: (_: string, listener: () => void) => { mediaListener = listener; }, removeEventListener: vi.fn() })));
  vi.mocked(invoke).mockImplementation(name => Promise.resolve(name === "music_my_playlists" ? [] : false));
});
afterEach(async () => {
  cleanup(); (await import("../src/lib/player")).player.dispose(); vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "fullscreenElement"); Reflect.deleteProperty(document.documentElement, "requestFullscreen");
});

it("preserves all seven primary entries in order and the workbench child order", () => {
  render(<Navigation />);
  expect(mainNav().getAllByRole("button").map(button => button.getAttribute("aria-label")))
    .toEqual(["工作台", "常用应用", "应用", "Agent", "用量中心", "音乐播放器", "设置"]);
  expect(within(screen.getByRole("navigation", { name: "工作台子项" })).getAllByRole("button").map(button => button.textContent))
    .toEqual(["今日", "日程", "24h时间安排", "待办", "资金", "日记", "任务中心", "复盘"]);
  const todayButton = within(screen.getByRole("navigation", { name: "工作台子项" })).getByRole("button", { name: "今日" });
  expect(todayButton.querySelector(".today-sky-icon")?.getAttribute("data-active")).toBe("true");
  expect(within(screen.getByRole("navigation", { name: "工作台子项" })).getByRole("button", { name: "日程" }).querySelector(".icon")).toBeTruthy();
});

it("keeps categories and applications at separate levels and preserves category collapse across entries", () => {
  render(<Navigation />); fireEvent.click(mainNav().getByRole("button", { name: "应用" }));
  const software = screen.getByRole("navigation", { name: "应用子项" });
  expect(within(software).getByText("爱奇艺").closest(".nav-third-level")).toBeTruthy();
  expect([...software.querySelectorAll(".nav-cat>span:first-child")].map(node => node.textContent)).toEqual(["影视", "音乐", "AI"]);
  fireEvent.click(within(software).getByRole("button", { name: /影视/ }));
  expect(screen.queryByText("爱奇艺")).toBeNull();
  fireEvent.click(mainNav().getByRole("button", { name: "工作台" })); fireEvent.click(mainNav().getByRole("button", { name: "应用" }));
  expect(screen.queryByText("爱奇艺")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /影视/ })); fireEvent.click(screen.getByText("爱奇艺"));
  expect(invoke).toHaveBeenCalledWith("launch_app", expect.objectContaining({ localName: "爱奇艺" }));
});

it("renders distinct bundled brand logos and semantic category icons without changing accessible names", () => {
  render(<Navigation />); fireEvent.click(mainNav().getByRole("button", { name: "应用" }));
  const software = screen.getByRole("navigation", { name: "应用子项" });
  expect([...software.querySelectorAll(".nav-cat-label .icon")].map(node => node.getAttribute("data-icon"))).toEqual(["film", "music", "ai"]);
  const icons = DEFAULT_APPS.map(app => {
    const button = within(software).getByRole("button", { name: app.name, exact: true });
    const icon = button.querySelector("img.brand-icon")!;
    expect(icon.getAttribute("src")).toMatch(/^\/brands\/.*\.(svg|ico)$/);
    expect(icon.getAttribute("aria-hidden")).toBe("true");
    expect(icon.getAttribute("alt")).toBe("");
    return icon.getAttribute("data-icon");
  });
  expect(new Set(icons).size).toBe(DEFAULT_APPS.length);
});

it("uses category fallbacks for edited built-ins and custom apps, including unknown categories", () => {
  expect(applicationIcon({ ...DEFAULT_APPS[0], name: "替换应用", category: "开发" })).toBe("code");
  expect(applicationIcon({ ...DEFAULT_APPS[0], target: "C:\\Tools\\app.exe", category: "工具" })).toBe("gear");
  expect(categoryIcon(" ai ")).toBe("ai");
  expect(categoryIcon("__proto__")).toBe("apps");
  expect(categoryIcon("constructor")).toBe("apps");
  localStorage.setItem("wb_apps", JSON.stringify([
    { id: "custom", name: "我的工具", target: "C:\\Tools\\app.exe", category: "工具", star: true },
    { id: "unknown", name: "自定义软件", target: "https://example.com", category: "自定分类" },
  ]));
  render(<Navigation />); fireEvent.click(mainNav().getByRole("button", { name: "应用" }));
  expect(screen.getByRole("button", { name: "我的工具", exact: true }).querySelector("svg")?.getAttribute("data-icon")).toBe("gear");
  expect(screen.getByRole("button", { name: "自定义软件", exact: true }).querySelector("svg")?.getAttribute("data-icon")).toBe("apps");
  fireEvent.click(mainNav().getByRole("button", { name: "常用应用" }));
  const pinned = screen.getByRole("button", { name: "我的工具", exact: true });
  expect(pinned.querySelector("svg")?.getAttribute("data-icon")).toBe("gear");
  expect(pinned.querySelector(".app-star [data-icon='star']")).toBeTruthy();
});

it("remembers each auxiliary expansion and directly routes Agent/usage/settings/music", () => {
  render(<Navigation />); fireEvent.click(mainNav().getByRole("button", { name: "工作台" }));
  fireEvent.click(mainNav().getByRole("button", { name: "应用" })); fireEvent.click(mainNav().getByRole("button", { name: "工作台" }));
  expect(screen.queryByRole("region", { name: "工作台功能" })).toBeNull();
  fireEvent.click(mainNav().getByRole("button", { name: "工作台" })); expect(screen.getByText("待办")).toBeTruthy();
  fireEvent.click(mainNav().getByRole("button", { name: "Agent" })); expect(screen.getByTestId("view").textContent).toBe("agent");
  const usage = mainNav().getByRole("button", { name: "用量中心" });
  fireEvent.click(usage);
  expect(screen.getByTestId("view").textContent).toBe("usage");
  expect(usage.getAttribute("aria-current")).toBe("page");
  fireEvent.click(mainNav().getByRole("button", { name: "设置" })); expect(screen.getByTestId("view").textContent).toBe("settings");
  fireEvent.click(mainNav().getByRole("button", { name: "音乐播放器" })); expect(openPlayer).toHaveBeenCalledOnce();
});

it("auto-collapses the auxiliary on narrow resize while preserving all primary entries and explicit reopening", () => {
  render(<Navigation />); act(() => { compact = true; mediaListener?.(); });
  expect(mainNav().getAllByRole("button")).toHaveLength(7); expect(screen.queryByText("待办")).toBeNull();
  fireEvent.click(mainNav().getByRole("button", { name: "工作台" })); expect(screen.getByText("待办")).toBeTruthy();
  fireEvent.click(screen.getByText("待办")); expect(screen.queryByText("日程")).toBeNull();
  expect(screen.getByTestId("view").textContent).toBe("todo");
});

it("keeps the pencil editor, custom add/edit/reorder and pinned applications backed by one list", () => {
  render(<Navigation />); fireEvent.click(mainNav().getByRole("button", { name: "应用" }));
  fireEvent.click(screen.getByRole("button", { name: "管理应用" }));
  const modal = within(screen.getByRole("dialog", { name: "管理应用" }));
  fireEvent.click(modal.getByRole("button", { name: "下移爱奇艺" }));
  expect(JSON.parse(localStorage.getItem("wb_apps")!)[0].name).toBe("优酷");
  fireEvent.change(modal.getByPlaceholderText("应用名称"), { target: { value: "我的工具" } });
  fireEvent.change(modal.getByPlaceholderText("分类：影视 / 音乐 / AI / 自定义"), { target: { value: "工具" } });
  fireEvent.change(modal.getByPlaceholderText("网址（https://…）或本地程序路径"), { target: { value: "https://example.com" } });
  fireEvent.click(modal.getByRole("button", { name: "添加应用" }));
  const row = modal.getByText("我的工具").closest(".item")!;
  fireEvent.click(within(row as HTMLElement).getByTitle("编辑"));
  fireEvent.change(modal.getByPlaceholderText("名称"), { target: { value: "自定义工具" } });
  fireEvent.click(modal.getByRole("button", { name: "保存" }));
  fireEvent.click(within(modal.getByText("自定义工具").closest(".item") as HTMLElement).getByTitle("设为常用（侧边栏常用应用）"));
  fireEvent.click(modal.getByRole("button", { name: "完成" }));
  fireEvent.click(mainNav().getByRole("button", { name: "常用应用" })); expect(screen.getByText("自定义工具")).toBeTruthy();
  expect(JSON.parse(localStorage.getItem("wb_apps")!).at(-1)).toMatchObject({ name: "自定义工具", star: true, category: "工具" });
});

it("keeps the app draft open across pointer exit, outside clicks and drag release until Done", () => {
  render(<Navigation />);
  fireEvent.click(mainNav().getByRole("button", { name: "应用" }));
  fireEvent.click(screen.getByRole("button", { name: "管理应用" }));
  const dialog = screen.getByRole("dialog", { name: "管理应用" }), mask = dialog.parentElement!;
  const name = within(dialog).getByPlaceholderText("应用名称");
  fireEvent.change(name, { target: { value: "WorkBuddy" } });
  fireEvent.mouseLeave(dialog); fireEvent.pointerLeave(dialog); fireEvent.blur(name);
  fireEvent.click(mask);
  fireEvent.mouseDown(name); fireEvent.mouseUp(mask); fireEvent.click(mask);
  expect(screen.getByRole("dialog", { name: "管理应用" })).toBe(dialog);
  expect((name as HTMLInputElement).value).toBe("WorkBuddy");
  fireEvent.change(within(dialog).getByPlaceholderText("网址（https://…）或本地程序路径"), { target: { value: '"D:\\Workbuddy\\WorkBuddy.exe"' } });
  fireEvent.click(within(dialog).getByRole("button", { name: "添加应用" }));
  expect(JSON.parse(localStorage.getItem("wb_apps")!).at(-1).target).toBe("D:\\Workbuddy\\WorkBuddy.exe");
  fireEvent.click(within(dialog).getByRole("button", { name: "完成" }));
  expect(screen.queryByRole("dialog", { name: "管理应用" })).toBeNull();
});

it("mutually excludes queue/playlists and restores focus on Escape without touching playback", async () => {
  const { MusicPlayer } = await import("../src/components/MusicPlayer"), { player } = await import("../src/lib/player");
  await player.setQueue([{ id: "one", source: "local", localUrl: "blob:fixture", name: "示例曲目", artist: "", album: "", pic: "", durationMs: 120000 }], 0);
  player.seek(35); const audio = player.audio, pauseCalls = (audio as unknown as AudioStub).pause.mock.calls.length;
  render(<MusicPlayer open onClose={vi.fn()} />); await act(async () => {});
  const queue = screen.getByTitle("播放队列"); queue.focus(); fireEvent.click(queue);
  expect(screen.getByRole("dialog", { name: "播放队列" })).toBeTruthy();
  const portalPlayer = document.querySelector(".mp-mask")!;
  expect(portalPlayer.parentElement).toBe(document.body);
  expect(screen.getByRole("dialog", { name: "播放队列" }).parentElement).toBe(portalPlayer);
  expect(screen.getByRole("button", { name: "本地曲库" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "酷狗", exact: true }));
  expect(within(screen.getByRole("dialog", { name: "播放队列" })).getByText("示例曲目")).toBeTruthy();
  fireEvent.click(screen.getByText("我的歌单"));
  expect(screen.queryByRole("dialog", { name: "播放队列" })).toBeNull(); expect(document.querySelectorAll(".music-drawer")).toHaveLength(1);
  expect(screen.getByRole("dialog", { name: "我的歌单" }).parentElement).toBe(portalPlayer);
  expect(screen.getByRole("tab", { name: "本地歌单" }).getAttribute("aria-selected")).toBe("true");
  fireEvent.click(queue); fireEvent.keyDown(window, { key: "Escape" });
  expect(document.querySelector(".music-drawer")).toBeNull(); expect(document.activeElement).toBe(queue);
  expect(player.audio).toBe(audio); expect(audio.currentTime).toBe(35); expect(audio.paused).toBe(false);
  expect((audio as unknown as AudioStub).pause).toHaveBeenCalledTimes(pauseCalls); expect(AudioStub.instances).toHaveLength(1);
});

it("keeps closing drawers inert and cancels their removal when reopened", async () => {
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  render(<MusicPlayer open onClose={vi.fn()} />); await act(async () => {});
  const queue = screen.getByTitle("播放队列");
  const playlists = screen.getByRole("button", { name: "歌单", exact: true });
  fireEvent.click(queue);
  const panel = screen.getByRole("dialog", { name: "播放队列" });
  let finishExit!: () => void;
  Object.defineProperty(panel, "getAnimations", { value: () => [{ finished: new Promise<void>(done => { finishExit = done; }) }] });

  fireEvent.click(playlists);
  expect(panel.isConnected).toBe(true);
  expect(panel.hasAttribute("inert")).toBe(true);
  expect(screen.queryByRole("dialog", { name: "播放队列" })).toBeNull();
  const playlistPanel = screen.getByRole("dialog", { name: "我的歌单" });
  expect(document.activeElement).toBe(within(playlistPanel).getByRole("button", { name: "关闭抽屉" }));

  fireEvent.click(queue);
  await act(async () => { finishExit(); });
  expect(screen.getByRole("dialog", { name: "播放队列" })).toBe(panel);
  expect(panel.hasAttribute("inert")).toBe(false);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(document.activeElement).toBe(queue);
  await act(async () => { finishExit(); });
  expect(panel.isConnected).toBe(false);
});

it("opening a playlist only navigates, and leaving its detail ignores late tracks without playing", async () => {
  let resolve!: (value: unknown) => void;
  vi.mocked(invoke).mockImplementation(name => name === "music_account_status" ? Promise.resolve({status:"unverified"})
    : name === "music_my_playlists" ? Promise.resolve([{ id: "remote", name: "远端歌单", trackCount: 1 }])
    : name === "playlist_list" ? Promise.resolve([]) : name === "netease_get_playlist_detail" ? new Promise(yes => { resolve = yes; }) : Promise.resolve(false));
  const { MusicPlayer } = await import("../src/components/MusicPlayer"), { player } = await import("../src/lib/player");
  const setQueue = vi.spyOn(player, "setQueue"); render(<MusicPlayer open onClose={vi.fn()} />); await act(async () => {});
  await act(async () => { fireEvent.click(screen.getByText("我的歌单")); });
  await act(async () => { fireEvent.click(screen.getByRole("tab", {name:"网易云音乐歌单"})); });
  fireEvent.click(await screen.findByText("远端歌单"));
  expect(screen.queryByLabelText("关闭抽屉")).toBeNull();
  expect(setQueue).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("← 返回我的歌单"));
  await act(async () => { resolve({id:"remote",name:"远端歌单",trackCount:1,songs:[{ id: "1", source: "netease", name: "迟到歌曲", artist: "歌手" }]}); });
  expect(screen.queryByText("迟到歌曲")).toBeNull();
  expect(setQueue).not.toHaveBeenCalled();
});

it("measures wrapped control heights and disconnects the observer on unmount", async () => {
  const changes: Array<() => void> = []; let height = 124; const disconnect = vi.fn();
  vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { changes.push(callback); } observe() {} disconnect = disconnect; });
  const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
    return { height: this.classList.contains("mp-bar") ? height : 0 } as DOMRect;
  });
  const { MusicPlayer } = await import("../src/components/MusicPlayer"); const { unmount } = render(<MusicPlayer open onClose={vi.fn()} />);
  expect((document.querySelector(".mp-mask") as HTMLElement).style.getPropertyValue("--music-bar-height")).toBe("124px");
  act(() => { height = 176; changes.forEach(changed => changed()); });
  await waitFor(() => expect((document.querySelector(".mp-mask") as HTMLElement).style.getPropertyValue("--music-bar-height")).toBe("176px"));
  unmount(); expect(disconnect).toHaveBeenCalled(); measure.mockRestore();
});

it("native fullscreen exit restores normal layout without restarting Audio", async () => {
  let fullscreen: Element | null = null;
  Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => fullscreen });
  Object.defineProperty(document.documentElement, "requestFullscreen", { configurable: true, value: vi.fn(async () => { fullscreen = document.documentElement; }) });
  const { MusicPlayer } = await import("../src/components/MusicPlayer"), { player } = await import("../src/lib/player");
  render(<MusicPlayer open onClose={vi.fn()} />); const audio = player.audio;
  await act(async () => { fireEvent.click(screen.getByText("全屏")); });
  expect(document.querySelector(".mp-mask.mp-pure")).toBeTruthy(); expect(document.querySelector(".mp-full-copy .mp-lyric-panel")).toBeTruthy();
  act(() => { fullscreen = null; document.dispatchEvent(new Event("fullscreenchange")); });
  expect(document.querySelector(".mp-mask.mp-pure")).toBeNull(); expect(player.audio).toBe(audio); expect(AudioStub.instances).toHaveLength(1);
  expect(document.body.textContent).not.toMatch(/百度百科|相似推荐/);
});

it("opens an online playlist inside the fullscreen drawer and returns to its platform", async () => {
  Object.defineProperty(document.documentElement, "requestFullscreen", { configurable: true, value: vi.fn(async () => {}) });
  vi.mocked(invoke).mockImplementation(async name => {
    if (name === "music_account_status") return {status:"unverified"};
    if (name === "music_my_playlists") return [{id:"remote",name:"全屏在线歌单",trackCount:1}];
    if (name === "netease_get_playlist_detail") return {
      id:"remote",name:"全屏在线歌单",trackCount:1,
      songs:[{id:"1",source:"netease",name:"测试歌曲",artist:"测试歌手"}],
    };
    return [];
  });
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  render(<MusicPlayer open onClose={vi.fn()} />);
  await act(async () => fireEvent.click(screen.getByRole("button", {name:"全屏",exact:true})));
  fireEvent.click(screen.getByRole("button",{name:"歌单",exact:true}));
  const drawer = within(screen.getByRole("dialog",{name:"我的歌单"}));
  fireEvent.click(drawer.getByRole("tab",{name:"网易云音乐歌单"}));
  fireEvent.click(await drawer.findByText("全屏在线歌单"));
  expect(await drawer.findByRole("region",{name:"网易云歌单详情"})).toBeTruthy();
  expect(await drawer.findByRole("button",{name:"播放 测试歌曲"})).toBeTruthy();
  fireEvent.click(drawer.getByRole("button",{name:"← 返回我的歌单"}));
  expect(drawer.getByRole("tab",{name:"网易云音乐歌单"}).getAttribute("aria-selected")).toBe("true");
  fireEvent.keyDown(window,{key:"Escape"});
  expect(screen.queryByRole("dialog",{name:"我的歌单"})).toBeNull();
  expect(document.querySelector(".mp-pure")).toBeTruthy();
});

it("uses the active local queue and playlist tab in fullscreen entered from the NetEase page", async () => {
  Object.defineProperty(document.documentElement, "requestFullscreen", { configurable: true, value: vi.fn(async () => {}) });
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  const { player } = await import("../src/lib/player");
  await player.setQueue([{ id: "local", source: "local", name: "本地全屏曲目", artist: "", album: "", pic: "", localUrl: "blob:fixture" }], 0);
  render(<MusicPlayer open onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", {name:"网易云",exact:true}));
  await act(async () => fireEvent.click(screen.getByRole("button", {name:"全屏",exact:true})));
  fireEvent.click(screen.getByTitle("播放队列"));
  const queue = within(screen.getByRole("dialog",{name:"播放队列"}));
  expect(queue.getByText("本地 · 播放队列（1）")).toBeTruthy();
  expect(queue.getByText("本地全屏曲目")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"歌单",exact:true}));
  expect(screen.getByRole("tab",{name:"本地歌单"}).getAttribute("aria-selected")).toBe("true");
});

it("closing to the global dock retains src/seek and reopening uses the same player panel", async () => {
  const { MusicPlayer } = await import("../src/components/MusicPlayer"), { player } = await import("../src/lib/player");
  await player.setQueue([{ id: "one", source: "local", localUrl: "blob:fixture", name: "示例曲目", artist: "歌手", album: "", pic: "", durationMs: 120000 }], 0);
  player.seek(42); const audio = player.audio;
  const { rerender } = render(<MusicPlayer open onClose={vi.fn()} onOpen={openPlayer} />), panel = document.querySelector(".mp-mask");
  rerender(<MusicPlayer open={false} onClose={vi.fn()} onOpen={openPlayer} />);
  expect(screen.getByLabelText("全局播放控制")).toBeTruthy(); fireEvent.click(screen.getByTitle("打开正在播放")); expect(openPlayer).toHaveBeenCalledOnce();
  rerender(<MusicPlayer open onClose={vi.fn()} onOpen={openPlayer} />);
  expect(screen.queryByLabelText("全局播放控制")).toBeNull(); expect(document.querySelector(".mp-mask")).toBe(panel);
  expect(player.audio).toBe(audio); expect(audio.src).toBe("blob:fixture"); expect(audio.currentTime).toBe(42); expect(AudioStub.instances).toHaveLength(1);
});

import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { LibraryTrack } from "../src/lib/music/library";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
// 首个用例会冷启动整组音乐/播放器模块；并行跑多个测试文件时 5s 默认预算会偶发超时（非功能失败）。
vi.setConfig({ testTimeout: 20000 });
class AudioStub extends EventTarget {
  static instances: AudioStub[] = [];
  src = ""; volume = 1; currentTime = 0; duration = 10; paused = true; ended = false; error = null;
  constructor() { super(); AudioStub.instances.push(this); }
  removeAttribute = vi.fn(() => { this.src = ""; });
  load = vi.fn(() => { this.currentTime = 0; this.ended = false; });
  play = vi.fn(async () => { this.paused = false; this.dispatchEvent(new Event("play")); });
  pause = vi.fn(() => { this.paused = true; this.dispatchEvent(new Event("pause")); });
}
const track: LibraryTrack = { id: "local-id", canonical_path: "C:\\音乐\\中文 空格.wav", title: "原标题", artists: ["原歌手"], album: "原专辑", duration_ms: 10000, availability: "available", lyric_path: null };
const changed: LibraryTrack = { ...track, title: "新标题", artists: ["歌手 A", "歌手 B"], album: null };
const result = { persisted: true, root_id: "root", track_count: 3, added_count: 1, updated_count: 0, duplicate_count: 2 };
const controls = () => ({ toggle: vi.fn(), prev: vi.fn(), next: vi.fn() });
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (cause: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks(); localStorage.clear();
  AudioStub.instances = []; vi.stubGlobal("Audio", AudioStub);
  vi.mocked(listen).mockResolvedValue(vi.fn());
  vi.mocked(invoke).mockImplementation(name => Promise.resolve(name === "library_list" ? { roots: [], tracks: [track] }
    : name === "library_pick_folder" ? "C:\\音乐" : name === "library_resolve_playback" ? { url: "http://asset.localhost/audio.wav", track }
    : name === "library_update_metadata" ? changed : name === "library_import_folder" ? result
    : name === "library_lyric" ? { status: "available", lrc: "[00:00]原歌词" } : undefined));
});
afterEach(async () => {
  cleanup(); (await import("../src/lib/player")).player.dispose();
  vi.unstubAllGlobals();
});
async function library(strict = false) {
  const { LocalLibrary } = await import("../src/components/music/LocalLibrary");
  const toast = vi.fn();
  const element = <LocalLibrary active showToast={toast} />;
  const view = render(strict ? <StrictMode>{element}</StrictMode> : element);
  await screen.findByRole("button", { name: "原标题" });
  return { view, toast };
}

it("folds multiple directories without changing playback and keeps directory actions available on expansion", async () => {
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_list" ? Promise.resolve({
    tracks: [track], roots: [{ id: "root-a", canonical_path: "C:\\音乐 A", track_count: 1, recursive: true }, { id: "root-b", canonical_path: "C:\\音乐 B", track_count: 0, recursive: false }],
  }) : base(name, args));
  const { player } = await import("../src/lib/player");
  const play = vi.spyOn(player, "setQueue");
  await library();
  const toggle = screen.getByRole("button", { name: "已导入 2 个文件夹" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryAllByRole("button", { name: "重新扫描" })).toHaveLength(0);
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getAllByRole("button", { name: "重新扫描" })).toHaveLength(2);
  await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "重新扫描" })[1]); });
  expect(invoke).toHaveBeenCalledWith("library_import_folder", expect.objectContaining({ path: "C:\\音乐 B", recursive: false }));
  fireEvent.click(toggle);
  expect(screen.getByRole("button", { name: "原标题" })).toBeTruthy();
  expect(play).not.toHaveBeenCalled();
});
function edit() {
  fireEvent.click(screen.getByRole("button", { name: "编辑歌曲信息原标题" }));
  fireEvent.change(screen.getByLabelText("标题（Title）"), { target: { value: "  新标题  " } });
  fireEvent.change(screen.getByLabelText("歌手（Artist，每行一位）"), { target: { value: " 歌手 A \n歌手 B\n歌手 A\n " } });
  fireEvent.change(screen.getByLabelText("专辑（Album）"), { target: { value: " " } });
}

it("reveals only by registered ID, isolates row actions from playback, and reports failure", async () => {
  const { player } = await import("../src/lib/player");
  const play = vi.spyOn(player, "setQueue");
  await library();
  const openReveal = async () => {
    fireEvent.click(screen.getByRole("button", { name: "更多操作原标题" }));
    const button = screen.getByRole("menuitem", { name: "在文件夹中打开" });
    await act(async () => { fireEvent.click(button); });
  };
  await openReveal();
  expect(invoke).toHaveBeenCalledWith("library_reveal_track", { trackId: track.id });
  expect(play).not.toHaveBeenCalled();
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_reveal_track" ? Promise.reject("[file_missing] 文件缺失") : base(name, args));
  await openReveal();
  expect(screen.getByRole("alert").textContent).toContain("文件缺失");
  expect(screen.getByRole("button", { name: "原标题" })).toBeTruthy();
});

it("saves normalized metadata once after commit and immediately updates search results", async () => {
  const commit = deferred<LibraryTrack>();
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_update_metadata" ? commit.promise : base(name, args));
  const { player } = await import("../src/lib/player");
  const sync = vi.spyOn(player, "updateLocalTrackMetadata");
  const { toast } = await library(); edit();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "保存" })); fireEvent.submit(screen.getByRole("dialog").querySelector("form")!); });
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "library_update_metadata")).toHaveLength(1);
  expect(invoke).toHaveBeenCalledWith("library_update_metadata", { trackId: track.id, metadata: { title: "新标题", artists: ["歌手 A", "歌手 B"], album: null } });
  expect(screen.getByRole("button", { name: "原标题" })).toBeTruthy();
  expect(sync).not.toHaveBeenCalled(); expect(toast).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(screen.getByRole("dialog"));
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(screen.getByRole("dialog")).toBeTruthy();
  await act(async () => commit.resolve(changed));
  expect(screen.queryByRole("dialog")).toBeNull(); expect(sync).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByLabelText("搜索本地曲库"), { target: { value: "歌手 B" } });
  expect(screen.getByRole("button", { name: "新标题" })).toBeTruthy();
  fireEvent.change(screen.getByLabelText("搜索本地曲库"), { target: { value: "原标题" } });
  expect(screen.queryByRole("button", { name: "新标题" })).toBeNull();
});

it("invalid titles never invoke a save and failed saves retain edits, list and player", async () => {
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_update_metadata" ? Promise.reject("[storage] 数据库写入失败") : base(name, args));
  const { player } = await import("../src/lib/player");
  const sync = vi.spyOn(player, "updateLocalTrackMetadata");
  await library(); edit();
  fireEvent.change(screen.getByLabelText("标题（Title）"), { target: { value: " " } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "保存" })));
  expect(screen.getByRole("alert").textContent).toContain("不能为空");
  expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "library_update_metadata")).toBe(false);
  fireEvent.change(screen.getByLabelText("标题（Title）"), { target: { value: "新标题" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "保存" })));
  expect(screen.getByRole("alert").textContent).toContain("数据库写入失败");
  expect((screen.getByLabelText("标题（Title）") as HTMLInputElement).value).toBe("新标题");
  expect(screen.getByRole("button", { name: "原标题" })).toBeTruthy(); expect(sync).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "保存" }).hasAttribute("disabled")).toBe(false);
});

it("a durable metadata commit syncs the singleton even after the editor unmounts", async () => {
  const commit = deferred<LibraryTrack>(); const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_update_metadata" ? commit.promise : base(name, args));
  const { player } = await import("../src/lib/player"); const sync = vi.spyOn(player, "updateLocalTrackMetadata");
  const { view } = await library(); edit();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "保存" })));
  view.unmount(); await act(async () => commit.resolve(changed));
  expect(sync).toHaveBeenCalledOnce(); expect(sync.mock.calls[0][0].title).toBe("新标题");
});

it.each([false, true])("metadata sync keeps one Audio, source, seek and paused=%s", async paused => {
  const { player } = await import("../src/lib/player");
  const { libraryTrack } = await import("../src/lib/music/library"); const { toSong } = await import("../src/lib/music/bridge");
  await player.setQueue([toSong(libraryTrack(track))], 0);
  if (paused) player.toggle(); player.seek(4);
  const audio = player.audio as unknown as AudioStub, source = audio.src, calls = audio.play.mock.calls.length;
  const loads = audio.load.mock.calls.length, pauses = audio.pause.mock.calls.length;
  await library(); edit();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "保存" })));
  expect(player.song?.name).toBe("新标题"); expect(player.displaySong?.artist).toBe("歌手 A/歌手 B");
  expect(player.queueFor("local")[0].album).toBe("");
  expect(AudioStub.instances).toHaveLength(1); expect(player.audio).toBe(audio);
  expect(audio.src).toBe(source); expect(audio.currentTime).toBe(4); expect(audio.paused).toBe(paused);
  expect(audio.play).toHaveBeenCalledTimes(calls); expect(audio.load).toHaveBeenCalledTimes(loads); expect(audio.pause).toHaveBeenCalledTimes(pauses);
});

it("late playback resolution and lyrics cannot overwrite committed metadata or newer lyrics", async () => {
  const resolution = deferred<{ url: string; track: LibraryTrack }>(), oldLyrics = deferred<{ status: "available"; lrc: string }>();
  const base = vi.mocked(invoke).getMockImplementation()!;
  let reads = 0;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_resolve_playback" ? resolution.promise
    : name === "library_lyric" ? (++reads === 1 ? oldLyrics.promise : Promise.resolve({ status: "available", lrc: "[00:00]新歌词" })) : base(name, args));
  const { player } = await import("../src/lib/player"); const { musicService } = await import("../src/lib/music/service");
  const { libraryTrack } = await import("../src/lib/music/library"); const { toSong } = await import("../src/lib/music/bridge");
  const lyrics = vi.spyOn(musicService, "lyrics");
  const playing = player.setQueue([toSong(libraryTrack(track))], 0);
  player.updateLocalTrackMetadata(libraryTrack(changed));
  resolution.resolve({ url: "http://asset.localhost/audio.wav", track }); await playing;
  expect(player.displaySong?.name).toBe("新标题"); expect(lyrics.mock.calls[0][0].title).toBe("新标题");
  player.updateLocalTrackMetadata(libraryTrack({ ...changed, title: "最新标题" })); await flush();
  oldLyrics.resolve({ status: "available", lrc: "[00:00]迟到旧歌词" }); await flush();
  expect(player.lyrics).toContain("新歌词"); expect(player.displaySong?.name).toBe("最新标题");
});

it("editing another local track leaves online playback and session Blob entries intact", async () => {
  const { player } = await import("../src/lib/player"); const { libraryTrack } = await import("../src/lib/music/library");
  const { toSong } = await import("../src/lib/music/bridge");
  const blob = { ...toSong(libraryTrack(track)), localUrl: "blob:session" };
  player.addToQueue(blob);
  const online = { ...blob, source: "netease", localUrl: undefined, name: "在线曲目" };
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_play_url" ? Promise.resolve("https://audio/online") : name === "music_lyric" ? Promise.resolve("") : base(name, args));
  await player.setQueue([online], 0); const calls = vi.mocked(invoke).mock.calls.length;
  player.updateLocalTrackMetadata(libraryTrack(changed));
  expect(player.displaySong?.name).toBe("在线曲目"); expect(player.queueFor("local")[0]).toBe(blob);
  expect(vi.mocked(invoke).mock.calls).toHaveLength(calls); expect(player.playing).toBe(true);
});

it("editor focus, text/IME keys and buttons stay independent of player shortcuts under StrictMode", async () => {
  const { PlayerKeyboard } = await import("../src/lib/playerKeyboard"); const actions = controls();
  const keyboard = new PlayerKeyboard(actions);
  try {
    await library(true);
    const opener = screen.getByRole("button", { name: "编辑歌曲信息原标题" }); opener.focus();
    fireEvent.click(opener);
    const title = screen.getByLabelText("标题（Title）"); expect(document.activeElement).toBe(title);
    for (const element of [title, screen.getByLabelText("歌手（Artist，每行一位）"), screen.getByLabelText("专辑（Album）"), screen.getByRole("button", { name: "保存" })]) {
      element.focus();
      for (const key of [" ", "ArrowLeft", "ArrowRight"]) {
        const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
        element.dispatchEvent(event); expect(event.defaultPrevented).toBe(false); expect(document.activeElement).toBe(element);
        element.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
      }
    }
    expect(actions.toggle).not.toHaveBeenCalled(); expect(actions.next).not.toHaveBeenCalled(); expect(actions.prev).not.toHaveBeenCalled();
    const save = screen.getByRole("button", { name: "保存" }); save.focus();
    fireEvent.keyDown(save, { key: "Tab" }); expect(document.activeElement).toBe(title);
    fireEvent.keyDown(title, { key: "Tab", shiftKey: true }); expect(document.activeElement).toBe(save);
    fireEvent.keyDown(save, { key: "Escape", isComposing: true }); expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(save, { key: "Escape" }); expect(screen.queryByRole("dialog")).toBeNull(); expect(document.activeElement).toBe(opener);
    fireEvent.keyDown(opener, { key: " " }); fireEvent.keyUp(opener, { key: " " }); expect(actions.toggle).toHaveBeenCalledOnce();
  } finally { keyboard.dispose(); }
});

it("HMR preserves committed queue metadata, releases old Audio and leaves one keyboard owner", async () => {
  const { player } = await import("../src/lib/player"); const { libraryTrack } = await import("../src/lib/music/library");
  const { toSong } = await import("../src/lib/music/bridge");
  const { PlayerKeyboard } = await import("../src/lib/playerKeyboard"); const oldActions = controls(); const oldKeyboard = new PlayerKeyboard(oldActions);
  await player.setQueue([toSong(libraryTrack(track))], 0);
  player.updateLocalTrackMetadata(libraryTrack(changed));
  const { view } = await library(); edit(); view.unmount();
  player.prepareReplacement(); vi.resetModules();
  const replacement = (await import("../src/lib/player")).player;
  const NewKeyboard = (await import("../src/lib/playerKeyboard")).PlayerKeyboard;
  const newActions = controls(), newKeyboard = new NewKeyboard(newActions); oldKeyboard.dispose();
  try {
    expect(player.audio.src).toBe(""); expect(replacement.audio.src).toBe(""); expect(replacement.playing).toBe(false);
    expect(replacement.song?.name).toBe("新标题"); expect(screen.queryByRole("dialog")).toBeNull();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    document.body.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true }));
    expect(newActions.toggle).toHaveBeenCalledOnce(); expect(oldActions.toggle).not.toHaveBeenCalled();
  } finally { newKeyboard.dispose(); }
});

it("duplicate notice appears only after durable success and can be dismissed", async () => {
  const commit = deferred<typeof result>(); const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_import_folder" ? commit.promise : base(name, args));
  const { toast } = await library();
  await act(async () => fireEvent.click(screen.getByText("导入文件夹")));
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => commit.resolve(result));
  expect(screen.getByRole("dialog").textContent).toContain("检测到 2 首重复歌曲，已自动跳过");
  expect(toast).toHaveBeenCalledWith("导入完成：新增 1 首，更新 0 首，跳过重复 2 首");
  fireEvent.click(screen.getByRole("button", { name: "知道了" })); expect(screen.queryByRole("dialog")).toBeNull();
});

it("a renamed-copy rescan reports skips while retaining only the canonical library row", async () => {
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_import_folder"
    ? Promise.resolve({ ...result, track_count: 2, added_count: 0, duplicate_count: 2 }) : base(name, args));
  const { toast } = await library();
  await act(async () => fireEvent.click(screen.getByText("导入文件夹")));
  expect(screen.getByRole("dialog").textContent).toContain("检测到 2 首重复歌曲，已自动跳过");
  expect(screen.getAllByRole("button", { name: "原标题" })).toHaveLength(1);
  expect(screen.getByText("本地曲库 · 1 首")).toBeTruthy();
  expect(toast).toHaveBeenCalledWith("导入完成：新增 0 首，更新 0 首，跳过重复 2 首");
});

it.each(["[storage] 事务失败", "[cancelled] 已取消", "uncommitted"])("failed import %s shows no duplicate success notice", async failure => {
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_import_folder"
    ? failure === "uncommitted" ? Promise.resolve({ ...result, persisted: false }) : Promise.reject(failure) : base(name, args));
  const { toast } = await library(); await act(async () => fireEvent.click(screen.getByText("导入文件夹")));
  expect(screen.queryByRole("dialog")).toBeNull(); expect(screen.getByRole("button", { name: "原标题" })).toBeTruthy();
  expect(toast.mock.calls.some(([message]) => message.startsWith("导入完成"))).toBe(false);
});

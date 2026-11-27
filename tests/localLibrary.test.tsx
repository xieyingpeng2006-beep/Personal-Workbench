import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { LibrarySnapshot, LibraryTrack } from "../src/lib/music/library";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 10; paused = true; ended = false; error = null;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; this.ended = false; }
  play = vi.fn(async () => { this.paused = false; this.dispatchEvent(new Event("play")); });
  pause() { this.paused = true; this.dispatchEvent(new Event("pause")); }
}
const track: LibraryTrack = { id: "uuid-local", canonical_path: "C:\\音乐\\本地.wav", title: "本地测试歌", artists: ["作者"], album: null, duration_ms: 10000, availability: "available", lyric_path: "C:\\音乐\\本地.lrc" };
const initial: LibrarySnapshot = { roots: [], tracks: [track] };

it("marks a local Audio failure in the list and clears it after a successful retry", async () => {
  const { player } = await import("../src/lib/player");
  const { LocalLibrary } = await import("../src/components/music/LocalLibrary");
  const { toSong } = await import("../src/lib/music/bridge");
  const { libraryTrack } = await import("../src/lib/music/library");
  render(<LocalLibrary active />);
  await screen.findByText(track.title);
  await act(async () => { await player.setQueue([toSong(libraryTrack(track))], 0); });
  const audio = player.audio;
  await act(async () => {
    Object.defineProperty(audio, "error", { configurable: true, value: { code: 3, message: "decode failed" } });
    audio.dispatchEvent(new Event("error"));
  });
  expect(screen.getByText("损坏/无法播放").className).toBe("local-track-error");
  expect(player.loading).toBe(false);
  Object.defineProperty(audio, "error", { configurable: true, value: null });
  await act(async () => { await player.setQueue([toSong(libraryTrack(track))], 0); });
  expect(screen.queryByText("损坏/无法播放")).toBeNull();
  expect(player.audio).toBe(audio);
});

it("remaps merged library references without resetting active media or pause", async () => {
  const { player } = await import("../src/lib/player");
  const { toSong } = await import("../src/lib/music/bridge");
  const { libraryTrack } = await import("../src/lib/music/library");
  await player.setQueue([toSong(libraryTrack(track))], 0);
  player.toggle(); player.seek(5);
  const audio = player.audio, src = audio.src;
  player.remapLocalTracks({ [track.id]: "survivor" });
  expect(player.song?.id).toBe("survivor");
  expect(player.audio).toBe(audio); expect(audio.src).toBe(src);
  expect(audio.currentTime).toBe(5); expect(audio.paused).toBe(true);
});
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (cause: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
beforeEach(() => {
  localStorage.removeItem("wb_local_lyric_cache_v1");
  vi.resetModules(); vi.resetAllMocks(); vi.stubGlobal("Audio", AudioStub);
  vi.mocked(listen).mockResolvedValue(vi.fn());
  vi.mocked(invoke).mockImplementation(name => Promise.resolve(name === "library_list" ? initial
    : name === "library_pick_folder" ? "C:\\音乐" : name === "library_resolve_playback" ? { url: "http://asset.localhost/local.wav", track }
    : name === "library_lyric" ? { status: "available", lrc: "[00:00]第一行\n[00:05]第二行" }
    : name === "music_search" ? [] : name === "music_play_url" ? "online" : name === "music_lyric" ? "" : undefined));
});
afterEach(async () => { cleanup(); (await import("../src/lib/player")).player.dispose(); vi.unstubAllGlobals(); });

it.each([
  ["Macintosh", "", { trackId: track.id, oggCompatibility: true }],
  ["Macintosh", "maybe", { trackId: track.id, oggCompatibility: true }],
  ["Macintosh", "probably", { trackId: track.id, oggCompatibility: false }],
  ["Windows", "", { trackId: track.id }],
] as const)("uses the appropriate Ogg playback request for %s with %s support", async (platform, opus, args) => {
  const userAgent = vi.spyOn(navigator, "userAgent", "get").mockReturnValue(platform);
  const codecs = vi.spyOn(HTMLMediaElement.prototype, "canPlayType")
    .mockImplementation(type => type.includes("opus") ? opus : "probably");
  try {
    const { player } = await import("../src/lib/player");
    const { toSong } = await import("../src/lib/music/bridge");
    const { libraryTrack } = await import("../src/lib/music/library");
    await player.setQueue([toSong(libraryTrack(track))], 0);
    expect(invoke).toHaveBeenCalledWith("library_resolve_playback", { ...args, requestId: expect.any(String) });
  } finally {
    codecs.mockRestore();
    userAgent.mockRestore();
  }
});

it("waits for progress subscription and durable import success before refreshing", async () => {
  const subscription = deferred<() => void>(), commit = deferred<{ root_id: string; track_count: number; persisted: true }>();
  const unsubscribe = vi.fn(); vi.mocked(listen).mockReturnValue(subscription.promise);
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_import_folder" ? commit.promise : calls(name, args));
  const { LocalLibrary } = await import("../src/components/music/LocalLibrary");
  const toast = vi.fn(); render(<LocalLibrary active showToast={toast} />);
  await screen.findByText("本地测试歌");
  await act(async () => { fireEvent.click(screen.getByText("导入文件夹")); });
  expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "library_import_folder")).toBe(false);
  await act(async () => subscription.resolve(unsubscribe));
  expect(invoke).toHaveBeenCalledWith("library_import_folder", expect.objectContaining({ path: "C:\\音乐", recursive: true, requestId: expect.any(String) }));
  expect(screen.getByText("导入文件夹").hasAttribute("disabled")).toBe(true);
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "library_list")).toHaveLength(1);
  await act(async () => commit.resolve({ root_id: "root", track_count: 1, persisted: true }));
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "library_list")).toHaveLength(2);
  expect(unsubscribe).toHaveBeenCalledOnce(); expect(toast).toHaveBeenCalledWith("导入完成：1 首");
});

it("failed and cancelled imports retain the old library and never show success", async () => {
  const { player } = await import("../src/lib/player");
  const refreshLyrics = vi.spyOn(player, "refreshLocalLyrics");
  const calls = vi.mocked(invoke).getMockImplementation()!;
  let cancelled = false;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_import_folder" ? Promise.reject(cancelled ? "[cancelled] 导入已取消" : "[storage] 事务回滚") : calls(name, args));
  const { LocalLibrary } = await import("../src/components/music/LocalLibrary");
  const toast = vi.fn(); render(<LocalLibrary active showToast={toast} />);
  await screen.findByText("本地测试歌");
  await act(async () => { fireEvent.click(screen.getByText("导入文件夹")); });
  expect(screen.getByRole("alert").textContent).toContain("事务回滚");
  expect(screen.getByText("本地测试歌")).toBeTruthy();
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "library_list")).toHaveLength(1);
  cancelled = true; toast.mockClear();
  await act(async () => { fireEvent.click(screen.getByText("导入文件夹")); });
  expect(screen.queryByRole("alert")).toBeNull(); expect(toast).not.toHaveBeenCalled();
  expect(screen.getByText("本地测试歌")).toBeTruthy();
  expect(refreshLyrics).not.toHaveBeenCalled();
});

it("rescan commit refreshes current local lyrics while retaining display, Audio, seek and pause", async () => {
  const { player } = await import("../src/lib/player");
  const { toSong } = await import("../src/lib/music/bridge");
  const { libraryTrack } = await import("../src/lib/music/library");
  await player.setQueue([toSong(libraryTrack(track))], 0);
  player.toggle(); player.seek(6);
  const audio = player.audio, source = audio.src, plays = (audio as unknown as AudioStub).play.mock.calls.length;
  const lyrics = deferred<{ status: "available"; lrc: string }>(), commit = deferred<{ persisted: true; root_id: string; track_count: number }>();
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_list" ? Promise.resolve({ ...initial, roots: [{ id: "root", canonical_path: "C:\\音乐", recursive: true, last_scan_at: null, track_count: 1 }] })
    : name === "library_import_folder" ? commit.promise : name === "library_lyric" ? lyrics.promise : calls(name, args));
  const { LocalLibrary } = await import("../src/components/music/LocalLibrary");
  const { MusicLyrics } = await import("../src/components/music/PlayerParts");
  render(<><LocalLibrary active /><MusicLyrics /></>); await screen.findByText("本地测试歌");
  const before = vi.mocked(invoke).mock.calls.filter(([name]) => name === "library_lyric").length;
  await act(async () => { fireEvent.click(screen.getByText("重新扫描")); });
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "library_lyric")).toHaveLength(before);
  await act(async () => commit.resolve({ persisted: true, root_id: "root", track_count: 1 }));
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "library_lyric")).toHaveLength(before + 1);
  expect(screen.getByText("第二行")).toBeTruthy(); expect(player.lyrics).toContain("第一行");
  expect(player.audio).toBe(audio); expect(audio.src).toBe(source); expect(audio.currentTime).toBe(6); expect(audio.paused).toBe(true);
  expect((audio as unknown as AudioStub).play).toHaveBeenCalledTimes(plays);
  await act(async () => lyrics.resolve({ status: "available", lrc: "[00:00]新歌词\n[00:05]刷新第二行" }));
  expect(screen.getByRole("button", { name: "刷新第二行" }).getAttribute("aria-current")).toBe("true");
  expect(screen.queryByText("第二行")).toBeNull(); expect(audio.currentTime).toBe(6); expect(audio.paused).toBe(true);
});

it("lyric refresh failures retain old text and a successful missing-file result shows the empty state", async () => {
  const { player } = await import("../src/lib/player");
  const { toSong } = await import("../src/lib/music/bridge");
  const { libraryTrack } = await import("../src/lib/music/library");
  await player.setQueue([toSong(libraryTrack(track))], 0);
  player.toggle(); player.seek(4);
  const old = player.lyrics, audio = player.audio;
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_lyric" ? Promise.reject("[permission] 歌词路径无效") : calls(name, args));
  await player.refreshLocalLyrics();
  expect(player.lyrics).toBe(old); expect(player.error).toContain("歌词路径无效");
  expect(audio.paused).toBe(true); expect(audio.currentTime).toBe(4);
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_lyric" ? Promise.resolve({ status: "none", lrc: "" }) : calls(name, args));
  await player.refreshLocalLyrics();
  const { MusicLyrics } = await import("../src/components/music/PlayerParts");
  render(<MusicLyrics />); await screen.findByText("♪ 暂无歌词");
  expect(player.error).toBe(""); expect(player.audio).toBe(audio); expect(audio.paused).toBe(true);
});

it("the lyric retry button bypasses an empty match and preserves Audio, seek and pause while waiting", async () => {
  const { player } = await import("../src/lib/player");
  const { toSong } = await import("../src/lib/music/bridge");
  const { libraryTrack } = await import("../src/lib/music/library");
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_lyric" ? Promise.resolve({ status: "none", lrc: "" }) : calls(name, args));
  await player.setQueue([toSong(libraryTrack(track))], 0);
  await act(async () => {});
  player.toggle(); player.seek(6);
  const audio = player.audio, src = audio.src, plays = (audio as unknown as AudioStub).play.mock.calls.length;
  const remote = deferred<string>();
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_lyric" ? Promise.resolve({ status: "none", lrc: "" })
    : name === "music_search" ? Promise.resolve([{ source: "netease", id: "match", name: track.title, artist: "作者", duration_ms: 10000 }])
    : name === "music_lyric" ? remote.promise : calls(name, args));
  const { MusicLyrics } = await import("../src/components/music/PlayerParts");
  const { LibraryLyricActions } = await import("../src/components/music/LibraryLyricActions");
  render(<><MusicLyrics /><LibraryLyricActions track={track} disabled={false} /></>);
  expect(screen.getByText("可在歌曲详情中重新加载或导入歌词")).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "重新加载歌词" })); });
  expect(screen.getByRole("button", { name: "读取歌词…" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByText("♪ 正在匹配歌词")).toBeTruthy();
  expect(audio.src).toBe(src); expect(audio.currentTime).toBe(6); expect(audio.paused).toBe(true);
  await act(async () => remote.resolve("[00:00]开头\n[00:05]重试高亮"));
  expect(screen.getByRole("button", { name: "重试高亮" }).getAttribute("aria-current")).toBe("true");
  expect(screen.getByRole("button", { name: "重新加载歌词" }).hasAttribute("disabled")).toBe(false);
  expect(player.audio).toBe(audio); expect(audio.src).toBe(src); expect(audio.currentTime).toBe(6); expect(audio.paused).toBe(true);
  expect((audio as unknown as AudioStub).play).toHaveBeenCalledTimes(plays);
});

it("a rejected online lyric match is nonfatal and retry respects cooldown while local files still refresh", async () => {
  const { player } = await import("../src/lib/player");
  const { toSong } = await import("../src/lib/music/bridge");
  const { libraryTrack } = await import("../src/lib/music/library");
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_lyric" ? Promise.resolve({ status: "none", lrc: "" })
    : name === "music_search" ? Promise.resolve([{ source: "netease", id: "match", name: track.title, artist: "作者", duration_ms: 10000 }])
    : name === "music_lyric" ? Promise.reject("[upstream_rejected] 网易云服务拒绝（code 405）") : calls(name, args));
  await player.setQueue([toSong(libraryTrack(track))], 0); await act(async () => {});
  player.toggle(); player.seek(6);
  const audio = player.audio, src = audio.src, queue = player.queueFor("local");
  const { MusicLyrics } = await import("../src/components/music/PlayerParts");
  const { LibraryLyricActions } = await import("../src/components/music/LibraryLyricActions");
  render(<><MusicLyrics /><LibraryLyricActions track={track} disabled={false} /></>);
  expect(screen.getByRole("status").textContent).toContain("暂无匹配歌词");
  expect(player.error).toBe("");
  const searches = vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_search").length;
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "重新加载歌词" })); });
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_search")).toHaveLength(searches);
  expect(player.audio).toBe(audio); expect(audio.src).toBe(src); expect(audio.currentTime).toBe(6); expect(audio.paused).toBe(true);
  expect(player.queueFor("local")).toBe(queue);
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_lyric" ? Promise.resolve({ status: "available", lrc: "[00:00]本地优先" }) : calls(name, args));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "重新加载歌词" })); });
  expect(screen.getByText("本地优先")).toBeTruthy(); expect(screen.getByRole("status").textContent).toBe("已重新读取歌词");
});

it("late initial lyrics and superseded refreshes cannot overwrite the newest refresh", async () => {
  const { player } = await import("../src/lib/player");
  const { toSong } = await import("../src/lib/music/bridge");
  const { libraryTrack } = await import("../src/lib/music/library");
  const initialLyrics = deferred<{ status: "available"; lrc: string }>(), older = deferred<{ status: "available"; lrc: string }>();
  const calls = vi.mocked(invoke).getMockImplementation()!;
  let reads = 0;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_lyric" ? (++reads === 1 ? initialLyrics.promise : reads === 2 ? older.promise : Promise.resolve({ status: "available", lrc: "[00:00]最新歌词" })) : calls(name, args));
  await player.setQueue([toSong(libraryTrack(track))], 0);
  const refresh = player.refreshLocalLyrics();
  await player.refreshLocalLyrics();
  expect(player.lyrics).toContain("最新歌词");
  initialLyrics.resolve({ status: "available", lrc: "[00:00]过期首播歌词" });
  older.reject("[permission] 过期刷新错误"); await refresh; await act(async () => {});
  expect(player.lyrics).toContain("最新歌词"); expect(player.error).toBe("");
});

it("switching songs or disposing cancels refreshes, and online playback has no local refresh IPC", async () => {
  const { player } = await import("../src/lib/player");
  const { toSong } = await import("../src/lib/music/bridge");
  const { libraryTrack } = await import("../src/lib/music/library");
  await player.setQueue([toSong(libraryTrack(track))], 0);
  const late = deferred<{ status: "available"; lrc: string }>();
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_lyric" ? late.promise : calls(name, args));
  const refresh = player.refreshLocalLyrics();
  await player.setQueue([{ source: "netease", id: "online", name: "online", artist: "", album: "", pic: "", durationMs: 0 }], 0);
  const count = vi.mocked(invoke).mock.calls.length; await player.refreshLocalLyrics();
  expect(invoke).toHaveBeenCalledTimes(count);
  late.resolve({ status: "available", lrc: "[00:00]旧本地歌词" }); await refresh;
  expect(player.lyrics).toBe(""); expect(player.error).toBe("");
  await player.setQueue([toSong(libraryTrack(track))], 0);
  const disposed = deferred<{ status: "available"; lrc: string }>();
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_lyric" ? disposed.promise : calls(name, args));
  const afterDispose = player.refreshLocalLyrics(); player.dispose();
  disposed.reject("[permission] 迟到读取失败"); await afterDispose;
  expect(player.lyrics).toBe(""); expect(player.error).toBe(""); expect(player.audio.src).toBe("");
});

it("a successful import refreshes persistent lyrics even after the library panel unmounts", async () => {
  const { player } = await import("../src/lib/player");
  const refreshLyrics = vi.spyOn(player, "refreshLocalLyrics");
  const commit = deferred<{ persisted: true; root_id: string; track_count: number }>();
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_import_folder" ? commit.promise : calls(name, args));
  const { LocalLibrary } = await import("../src/components/music/LocalLibrary");
  const view = render(<LocalLibrary active />); await screen.findByText("本地测试歌");
  await act(async () => { fireEvent.click(screen.getByText("导入文件夹")); }); view.unmount();
  expect(refreshLyrics).not.toHaveBeenCalled();
  await act(async () => commit.resolve({ persisted: true, root_id: "root", track_count: 1 }));
  expect(refreshLyrics).toHaveBeenCalledOnce();
});

it("picker cancellation starts no import and listeners clean up when the view unmounts", async () => {
  const calls = vi.mocked(invoke).getMockImplementation()!;
  let pickerCancelled = true; const commit = deferred<never>(), unlisten = vi.fn();
  vi.mocked(listen).mockResolvedValue(unlisten);
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_pick_folder" ? Promise.resolve(pickerCancelled ? null : "C:\\音乐")
    : name === "library_import_folder" ? commit.promise : calls(name, args));
  const { LocalLibrary } = await import("../src/components/music/LocalLibrary");
  const view = render(<LocalLibrary active />); await screen.findByText("本地测试歌");
  await act(async () => { fireEvent.click(screen.getByText("导入文件夹")); });
  expect(listen).not.toHaveBeenCalled();
  pickerCancelled = false;
  await act(async () => { fireEvent.click(screen.getByText("导入文件夹")); });
  const args = vi.mocked(invoke).mock.calls.find(([name]) => name === "library_import_folder")![1];
  view.unmount();
  expect(invoke).toHaveBeenCalledWith("library_cancel_scan", { requestId: args!.requestId });
  await act(async () => commit.reject("[cancelled] cancelled"));
  expect(unlisten).toHaveBeenCalledOnce();
});

it("failed removal keeps the row and queue, successful removal stops only the removed local track", async () => {
  const { player } = await import("../src/lib/player");
  const { toSong } = await import("../src/lib/music/bridge");
  const { libraryTrack } = await import("../src/lib/music/library");
  await player.setQueue([toSong(libraryTrack(track))], 0);
  player.addToQueue({ source: "netease", id: "online", name: "online", artist: "", album: "", pic: "", durationMs: 0 });
  const calls = vi.mocked(invoke).getMockImplementation()!; let fail = true, removed = false;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_remove_track" ? (fail ? Promise.reject("[storage] failure") : (removed = true, Promise.resolve()))
    : name === "library_list" ? Promise.resolve(removed ? { roots: [], tracks: [] } : initial) : calls(name, args));
  const { LocalLibrary } = await import("../src/components/music/LocalLibrary");
  render(<LocalLibrary active />); await screen.findByText("本地测试歌");
  await act(async () => { fireEvent.click(screen.getByLabelText("从曲库移除本地测试歌")); });
  expect(screen.getByText("本地测试歌")).toBeTruthy(); expect(player.song?.id).toBe(track.id);
  fail = false;
  await act(async () => { fireEvent.click(screen.getByLabelText("从曲库移除本地测试歌")); });
  expect(screen.queryByText("本地测试歌")).toBeNull(); expect(player.audio.src).toBe("");
  expect(player.queueFor("netease")).toHaveLength(1);
});

it("plays registered asset media through the same Audio and scrolls LRC after seek without reloading", async () => {
  const { player } = await import("../src/lib/player");
  const { libraryTrack } = await import("../src/lib/music/library");
  const { toSong } = await import("../src/lib/music/bridge");
  const { MusicLyrics } = await import("../src/components/music/PlayerParts");
  const audio = player.audio;
  await player.setQueue([toSong(libraryTrack(track))], 0);
  render(<MusicLyrics />); await screen.findByText("第二行");
  const line = screen.getByRole("button", { name: "第二行" }), box = line.parentElement!;
  Object.defineProperty(line, "offsetTop", { value: 240 }); Object.defineProperty(box, "clientHeight", { value: 100 });
  Object.defineProperty(box, "scrollHeight", { value: 600 });
  vi.spyOn(box,"getBoundingClientRect").mockReturnValue({top:100,height:100} as DOMRect);
  vi.spyOn(line,"getBoundingClientRect").mockReturnValue({top:340,height:0} as DOMRect);
  act(() => player.seek(6));
  expect(line.classList.contains("on")).toBe(true); expect(box.scrollTop).toBe(190);
  act(() => { fireEvent.click(screen.getByText("第一行")); });
  expect(audio.currentTime).toBe(0);
  const calls = vi.mocked(invoke).mock.calls.length;
  await player.playAt(0); player.toggle(); player.toggle(); await act(async () => {});
  expect(invoke).toHaveBeenCalledTimes(calls);
  expect(player.audio).toBe(audio); expect(audio.src).toBe("http://asset.localhost/local.wav");
});

it("missing LRC shows the existing empty message and stale local lyrics cannot overwrite an online song", async () => {
  const { player } = await import("../src/lib/player");
  const { libraryTrack } = await import("../src/lib/music/library");
  const { toSong } = await import("../src/lib/music/bridge");
  const { MusicLyrics } = await import("../src/components/music/PlayerParts");
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_lyric" ? Promise.resolve({ status: "none", lrc: "" }) : calls(name, args));
  await player.setQueue([toSong(libraryTrack(track))], 0); render(<MusicLyrics />);
  await screen.findByText("♪ 暂无歌词");
  const late = deferred<{ status: "available"; lrc: string }>();
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_lyric" ? late.promise : calls(name, args));
  await act(async () => player.playAt(0, true));
  await act(async () => player.setQueue([{ source: "netease", id: "online", name: "online", artist: "", album: "", pic: "", durationMs: 0 }], 0));
  await act(async () => late.resolve({ status: "available", lrc: "[00:00]过期本地歌词" }));
  expect(player.lyrics).toBe(""); expect(player.error).toBe("");
  expect(player.song?.source).toBe("netease");
});

it("a late list read cannot replace the snapshot refreshed after a successful commit", async () => {
  const old = deferred<LibrarySnapshot>(); let reads = 0;
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_list" ? (++reads === 1 ? old.promise : Promise.resolve(initial))
    : name === "library_import_folder" ? Promise.resolve({ root_id: "root", track_count: 1, persisted: true }) : calls(name, args));
  const { LocalLibrary } = await import("../src/components/music/LocalLibrary");
  render(<LocalLibrary active />);
  await act(async () => { fireEvent.click(screen.getByText("导入文件夹")); });
  await screen.findByText("本地测试歌");
  await act(async () => old.resolve({ roots: [], tracks: [] }));
  expect(screen.getByText("本地测试歌")).toBeTruthy();
});

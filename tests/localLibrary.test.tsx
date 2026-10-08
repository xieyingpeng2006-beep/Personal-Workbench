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
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (cause: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks(); vi.stubGlobal("Audio", AudioStub);
  vi.mocked(listen).mockResolvedValue(vi.fn());
  vi.mocked(invoke).mockImplementation(name => Promise.resolve(name === "library_list" ? initial
    : name === "library_pick_folder" ? "C:\\音乐" : name === "library_resolve_playback" ? { url: "http://asset.localhost/local.wav", track }
    : name === "library_lyric" ? { status: "available", lrc: "[00:00]第一行\n[00:05]第二行" }
    : name === "music_play_url" ? "online" : name === "music_lyric" ? "" : undefined));
});
afterEach(async () => { cleanup(); (await import("../src/lib/player")).player.dispose(); vi.unstubAllGlobals(); });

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
  const line = screen.getByText("第二行"), box = line.parentElement!;
  Object.defineProperty(line, "offsetTop", { value: 240 }); Object.defineProperty(box, "clientHeight", { value: 100 });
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

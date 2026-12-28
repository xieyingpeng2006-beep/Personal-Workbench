import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { LibraryTrack } from "../src/lib/music/library";
const native = vi.hoisted(() => ({ subscribe: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: native.subscribe }) }));
vi.mock("../src/lib/db", () => ({ isDbReady: () => true }));
class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 3; paused = true; ended = false; error = null;
  play = vi.fn(async () => { this.paused = false; }); pause() { this.paused = true; }
  removeAttribute() { this.src = ""; } load() { this.currentTime = 0; }
}
const track = (id: string): LibraryTrack => ({ id, canonical_path: `C:\\music\\${id}.flac`, title: id, artists: ["歌手"], album: "专辑", duration_ms: 3000, availability: "available", lyric_path: null });
const committed = { root_id: "", track_count: 1, added_count: 1, updated_count: 0, duplicate_count: 0, persisted: true };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }
beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks(); vi.stubGlobal("Audio", AudioStub);
  vi.mocked(listen).mockResolvedValue(vi.fn()); native.subscribe.mockResolvedValue(vi.fn());
  vi.mocked(invoke).mockImplementation(async name => {
    if (name === "library_list") return { roots: [], tracks: [track("甲"), track("乙")] };
    if (name === "library_pick_files") return ["C:\\music\\甲.flac", "C:\\music\\加密.ncm"];
    if (name === "library_import_files") return committed;
    if (name === "playlist_list") return [{ id: "p", name: "我的本地歌单", track_count: 0 }];
    if (name === "playlist_items") return [];
    if (name === "playlist_add") return { id: "p", added: 2, duplicates: 0, skipped: 0, persisted: true };
    if (name === "music_account_status") return { status: "unconfigured" };
    if (name === "music_search") return [];
    return "";
  });
});
afterEach(async () => { cleanup(); (await import("../src/lib/player")).player.dispose(); vi.unstubAllGlobals(); });

it("multi-select import waits for commit, reports encrypted skips, and never scans a folder", async () => {
  const pending = deferred<unknown>(), original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_import_files" ? pending.promise : original(name, args));
  const { LocalLibrary } = await import("../src/components/music/LocalLibrary"); const toast = vi.fn();
  render(<LocalLibrary active showToast={toast} />); await screen.findByText("甲");
  await act(async () => { fireEvent.click(screen.getByText("导入歌曲")); });
  expect(invoke).toHaveBeenCalledWith("library_import_files", { paths: ["C:\\music\\甲.flac", "C:\\music\\加密.ncm"], requestId: expect.any(String) });
  expect(screen.getByText("导入歌曲").hasAttribute("disabled")).toBe(true); expect(toast).not.toHaveBeenCalled();
  const warning = "检测到加密格式文件，请使用第三方工具解密为 MP3/FLAC 后再导入，或前往官方客户端播放。";
  await act(async () => pending.resolve({ ...committed, skipped_count: 1, warnings: [warning] }));
  expect(toast).toHaveBeenCalledWith(warning); expect(screen.getByRole("status").textContent).toContain(warning);
  expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "library_import_folder")).toBe(false);
});

it("native window drop works with the library hidden and cleans up its subscription", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  const stop = vi.fn(); native.subscribe.mockResolvedValue(stop);
  const { LocalLibrary } = await import("../src/components/music/LocalLibrary"); const toast = vi.fn();
  const view = render(<LocalLibrary active={false} showToast={toast} />);
  await vi.waitFor(() => expect(native.subscribe).toHaveBeenCalledOnce());
  const receive = native.subscribe.mock.calls[0][0];
  await act(async () => receive({ payload: { type: "drop", paths: ["C:\\music\\乙.ogg"] } }));
  expect(invoke).toHaveBeenCalledWith("library_import_files", expect.objectContaining({ paths: ["C:\\music\\乙.ogg"] }));
  expect(toast).toHaveBeenCalledWith(expect.stringContaining("导入完成"));
  view.unmount(); expect(stop).toHaveBeenCalledOnce();
});

it("right-click removal waits for database success and keeps the row when storage fails", async () => {
  const { LocalLibrary } = await import("../src/components/music/LocalLibrary");
  const { PlaylistContextMenu } = await import("../src/components/music/PlaylistContextMenu");
  const { player } = await import("../src/lib/player"); const remove = vi.spyOn(player, "removeLocalTrack");
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_remove_track" ? Promise.reject("[storage] disk full") : original(name, args));
  render(<><LocalLibrary active /><PlaylistContextMenu /></>); await screen.findByText("甲");
  fireEvent.contextMenu(screen.getByText("甲")); await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "从曲库移除" })); });
  expect(screen.getByText("甲")).toBeTruthy(); expect(remove).not.toHaveBeenCalled(); expect(screen.getByRole("alert").textContent).toContain("disk full");
});

it("playlist picker retains checked songs across searches and submits one durable batch", async () => {
  const { PlaylistSongPicker } = await import("../src/components/music/PlaylistSongPicker");
  const added = vi.fn(), close = vi.fn(), original = vi.mocked(invoke).getMockImplementation()!, pending = deferred<unknown>();
  vi.mocked(invoke).mockImplementation((name, args) => name === "playlist_add" ? pending.promise : original(name, args));
  render(<PlaylistSongPicker id="p" onAdded={added} onClose={close} />);
  await screen.findByLabelText("甲 · 歌手"); fireEvent.click(screen.getByLabelText("甲 · 歌手"));
  fireEvent.change(screen.getByLabelText("搜索曲库歌曲"), { target: { value: "乙" } }); fireEvent.click(screen.getByLabelText("乙 · 歌手"));
  fireEvent.click(screen.getByText("加入歌单")); expect(added).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
  // Submit in checking order: earlier picks stay first and later picks append.
  expect(invoke).toHaveBeenCalledWith("playlist_add", { id: "p", name: null, songs: [expect.objectContaining({ id: "甲", source: "local" }), expect.objectContaining({ id: "乙", source: "local" })] });
  await act(async () => pending.resolve({ persisted: true, added: 2 })); expect(added).toHaveBeenCalledWith(2);
});

it("M3U audio-only folder displays the explicit Toast without opening a preview", async () => {
  const original = vi.mocked(invoke).getMockImplementation()!, toast = vi.fn();
  vi.mocked(invoke).mockImplementation((name, args) => name === "playlist_pick_import" ? Promise.reject("[unavailable] 未找到 .m3u 文件，请检查文件夹") : original(name, args));
  const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists"); render(<LocalPlaylists showToast={toast} />);
  await screen.findByText("我的本地歌单"); await act(async () => { fireEvent.click(screen.getByText("从文件夹导入 M3U")); });
  expect(toast).toHaveBeenCalledWith("未找到 .m3u 文件，请检查文件夹"); expect(screen.queryByRole("dialog")).toBeNull();
});

it("official no-URL playback is a gentle notice and a later free track can still play", async () => {
  const { player } = await import("../src/lib/player"); const { MusicError } = await import("../src/components/music/PlayerParts");
  const { NETEASE_UNAVAILABLE_MESSAGE } = await import("../src/lib/music/errors");
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_play_url" ? Promise.resolve(args?.id === "vip" ? { audio_url_present: false, url: null } : { audio_url_present: true, url: "http://127.0.0.1:3000/media/free" }) : original(name, args));
  render(<MusicError />); const audio = player.audio;
  const song = { source: "netease", id: "vip", name: "需要权限", artist: "歌手", album: "", pic: "", durationMs: 3000 };
  await act(async () => { await player.playSong(song); });
  expect(screen.getByRole("status").textContent).toBe(NETEASE_UNAVAILABLE_MESSAGE); expect(screen.queryByRole("alert")).toBeNull();
  expect(audio.src).toBe(""); expect(player.loading).toBe(false); expect(player.audio).toBe(audio);
  expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "music_search")).toBe(false);
  await act(async () => { await player.playSong({ ...song, id: "free" }); });
  expect(audio.src).toContain("/media/free"); expect(player.error).toBe(""); expect(player.audio).toBe(audio);
  expect(within(document.body).queryByText(NETEASE_UNAVAILABLE_MESSAGE)).toBeNull();
});

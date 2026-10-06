import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { RequestCancelled, RequestScope } from "../src/lib/requests";
import { fromSong, toSong } from "../src/lib/music/bridge";
import { musicContext } from "../src/lib/music/context";
import { fallbackMatch, MusicService } from "../src/lib/music/service";
import type { Track } from "../src/lib/music/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const track = (source: "netease" | "kugou" = "netease", id = "1"): Track => ({
  ref: { source, sourceTrackId: id }, title: "歌曲", artists: ["作者"], durationMs: null, access: "unknown",
});
const context = () => { const scope = new RequestScope(); return musicContext(scope, scope.start()); };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}
beforeEach(() => { vi.restoreAllMocks(); vi.mocked(invoke).mockReset(); });

it("normalizes backend snake-case metadata and bridges legacy Songs", async () => {
  vi.mocked(invoke).mockResolvedValue([{ source: "netease", id: "123", name: "歌", artist: "甲/乙",
    album: "专辑", pic: "cover", duration_ms: 123000, fee: 1 }]);
  const page = await new MusicService().search("netease", "歌", context());
  expect(page.items[0]).toMatchObject({ durationMs: 123000, artists: ["甲", "乙"], access: "account_required" });
  expect(toSong(page.items[0])).toMatchObject({ id: "123", durationMs: 123000, fee: 1 });
  expect(fromSong(toSong(page.items[0]))).toEqual(page.items[0]);
});

it("retains IPC names and independent child request IDs for URL and lyrics", async () => {
  vi.mocked(invoke).mockImplementation(name => Promise.resolve(name === "music_play_url" ? "https://audio" : "[00:01]歌词"));
  const service = new MusicService(), ctx = context();
  expect((await service.resolvePlayback(track(), ctx)).url).toBe("https://audio");
  expect(await service.lyrics(track(), ctx)).toEqual({ status: "available", lrc: "[00:01]歌词" });
  const calls = vi.mocked(invoke).mock.calls;
  expect(calls[0]).toEqual(["music_play_url", expect.objectContaining({ source: "netease", id: "1", requestId: expect.any(String) })]);
  expect(calls[0][1]!.requestId).not.toBe(calls[1][1]!.requestId);
  expect(calls[0][1]).not.toHaveProperty("signal");
});

it("declares Kugou limits and skips unsupported network operations", async () => {
  const service = new MusicService();
  expect(service.adapter("kugou").capabilities).toMatchObject({ playback: "best_effort", lyrics: "unsupported", playlists: "unsupported" });
  expect(await service.lyrics(track("kugou"), context())).toEqual({ status: "unsupported", lrc: "" });
  await expect(service.playlists("kugou", context())).rejects.toMatchObject({ kind: "unsupported" });
  expect(await service.accountStatus("local")).toEqual({ status: "unsupported" });
  await expect(service.clearAccount("local")).rejects.toMatchObject({ kind: "unsupported" });
  expect(invoke).not.toHaveBeenCalled();
});

it("merges same operation loads and honors cache TTL", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000), result = deferred<string>();
  vi.mocked(invoke).mockReturnValue(result.promise);
  const service = new MusicService(), ctx = context();
  const first = service.resolvePlayback(track(), ctx);
  expect(service.resolvePlayback(track(), ctx)).toBe(first);
  result.resolve("url"); await first;
  await service.resolvePlayback(track(), context());
  expect(invoke).toHaveBeenCalledOnce();
  clock.mockReturnValue(61_001);
  await service.resolvePlayback(track(), context());
  expect(invoke).toHaveBeenCalledTimes(2);
});

it("cancels old work without caching late results or starting fallback", async () => {
  const result = deferred<string>(); vi.mocked(invoke).mockReturnValue(result.promise);
  const service = new MusicService(), ctx = context(), wanted = track("kugou");
  const task = service.resolvePlayback(wanted, ctx);
  ctx.scope.cancel(); result.resolve("late");
  await expect(task).rejects.toBeInstanceOf(RequestCancelled);
  expect(service.cached(wanted)).toBeUndefined();
  expect(vi.mocked(invoke).mock.calls.map(call => call[0])).toEqual(["music_play_url", "cancel_request"]);
});

it("never falls back to an unrelated song or a different version", async () => {
  const wanted = track("kugou");
  expect(fallbackMatch(wanted, { ...track(), title: "歌曲（Live）" })).toBe(false);
  expect(fallbackMatch(wanted, { ...track(), artists: ["另一位"] })).toBe(false);
  vi.mocked(invoke).mockImplementation(name => name === "music_play_url"
    ? Promise.reject(new Error("酷狗直链解析失败或超时，建议换网易云源"))
    : Promise.resolve([{ source: "netease", id: "2", name: "另一首", artist: "作者", durationMs: 0 }]));
  await expect(new MusicService().resolvePlayback(wanted, context())).rejects.toMatchObject({ kind: "timeout" });
  expect(vi.mocked(invoke).mock.calls.filter(call => call[0] === "music_play_url")).toHaveLength(1);
});

it("keeps actual fallback identity and lyrics source in the cached resource", async () => {
  vi.mocked(invoke).mockImplementation((name, args) => {
    if (name === "music_play_url") return args?.source === "kugou" ? Promise.reject(new Error("unavailable")) : Promise.resolve("netease-url");
    if (name === "music_search") return Promise.resolve([{ source: "netease", id: "2", name: "歌曲", artist: "作者", durationMs: 10 }]);
    return Promise.resolve("网易云歌词");
  });
  const service = new MusicService(), ctx = context();
  const resource = await service.resolvePlayback(track("kugou"), ctx);
  expect(resource.requestedRef.source).toBe("kugou");
  expect(resource.resolvedTrack.ref).toEqual({ source: "netease", sourceTrackId: "2" });
  expect(resource.notice).toContain("自动切换");
  await service.lyrics(resource.resolvedTrack, ctx);
  expect(invoke).toHaveBeenLastCalledWith("music_lyric", expect.objectContaining({ source: "netease", id: "2" }));
  await service.resolvePlayback(track("kugou"), context());
  expect(vi.mocked(invoke).mock.calls.filter(call => call[0] === "music_search")).toHaveLength(1);
});

it("invalidates after successful account writes only and uses empty cookie to clear", async () => {
  const service = new MusicService(), listener = vi.fn(); service.onAccountChanged(listener);
  vi.mocked(invoke).mockResolvedValue("url"); await service.resolvePlayback(track(), context());
  vi.mocked(invoke).mockRejectedValueOnce(new Error("disk full"));
  await expect(service.saveAccount("netease", "test-only")).rejects.toMatchObject({ kind: "storage" });
  expect(service.cached(track())).toBeDefined(); expect(listener).not.toHaveBeenCalled();
  vi.mocked(invoke).mockResolvedValue(undefined);
  await service.clearAccount("netease");
  expect(invoke).toHaveBeenLastCalledWith("set_music_cookie", { platform: "netease", cookie: "" });
  expect(service.cached(track())).toBeUndefined(); expect(listener).toHaveBeenCalledOnce();
});

it("rejects old account URL results even for consumers without a player", async () => {
  const result = deferred<string>(), service = new MusicService();
  vi.mocked(invoke).mockImplementation(name => name === "music_play_url" ? result.promise : Promise.resolve());
  const task = service.resolvePlayback(track(), context());
  await service.saveAccount("netease", "test-only"); result.resolve("old-account-url");
  await expect(task).rejects.toBeInstanceOf(RequestCancelled);
  expect(service.cached(track())).toBeUndefined();
});

it("distinguishes configured credentials from verified login and maps playlists", async () => {
  const service = new MusicService();
  vi.mocked(invoke).mockResolvedValue(true);
  expect(await service.accountStatus("netease")).toEqual({ status: "configured" });
  vi.mocked(invoke).mockResolvedValue([{ id: 12, name: "歌单", trackCount: 2 }]);
  expect(await service.playlists("netease", context())).toEqual([{ id: "12", name: "歌单", trackCount: 2 }]);
  vi.mocked(invoke).mockResolvedValue([{ source: "netease", id: "1", name: "歌曲", artist: "作者", duration_ms: 100 }]);
  expect((await service.playlistTracks("netease", "12", context()))[0].durationMs).toBe(100);
});

it("preserves session-only local playback without network until the library phase", async () => {
  const local = fromSong({ source: "local", id: "session", name: "文件", artist: "", album: "", pic: "", durationMs: 0, localUrl: "blob:session" });
  expect((await new MusicService().resolvePlayback(local, context())).url).toBe("blob:session");
  expect(invoke).not.toHaveBeenCalled();
});

import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { RequestCancelled, RequestScope } from "../src/lib/requests";
import { fromSong, toSong } from "../src/lib/music/bridge";
import { musicContext } from "../src/lib/music/context";
import { fallbackMatch, MusicService } from "../src/lib/music/service";
import { musicError } from "../src/lib/music/errors";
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

it("declares Kugou lyric support and skips unsupported playlist and local account operations", async () => {
  const service = new MusicService();
  expect(service.adapter("kugou").capabilities).toMatchObject({ playback: "best_effort", lyrics: "supported", playlists: "unsupported" });
  vi.mocked(invoke).mockResolvedValueOnce("");
  expect(await service.lyrics(track("kugou"), context())).toEqual({ status: "none", lrc: "" });
  expect(invoke).toHaveBeenCalledWith("music_lyric", expect.objectContaining({ source: "kugou" }));
  vi.mocked(invoke).mockClear();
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
  expect(vi.mocked(invoke).mock.calls.map(call => call[0])).toEqual(["music_play_url", "music_release_session", "cancel_request"]);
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
  vi.mocked(invoke).mockResolvedValue({ status: "unverified" });
  expect(await service.accountStatus("netease")).toEqual({ status: "unverified" });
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

it("keeps normal empty search and no lyrics separate from failures", async () => {
  const service = new MusicService();
  vi.mocked(invoke).mockResolvedValueOnce([]).mockResolvedValueOnce("");
  expect(await service.search("netease", "无结果", context())).toEqual({ items: [] });
  expect(await service.lyrics(track(), context())).toEqual({ status: "none", lrc: "" });
  vi.mocked(invoke).mockRejectedValueOnce("[invalid_response] 网易云歌词响应格式异常");
  await expect(service.lyrics(track(), context())).rejects.toMatchObject({ kind: "invalid_response" });
});

it.each(["auth_required", "permission", "service", "network", "timeout", "invalid_response", "unavailable", "storage"])(
  "preserves explicit %s errors without guessing from cookie wording", async kind => {
    const message = "网易云响应失败，请检查 cookie";
    const error = musicError(`[${kind}] ${message}`);
    expect(error).toMatchObject({ kind, message });
    expect(String(error)).toBe(message);
    vi.mocked(invoke).mockRejectedValueOnce(`[${kind}] ${message}`);
    await expect(new MusicService().search("netease", "歌", context())).rejects.toMatchObject({ kind, message });
  });

it("discards account status after cancellation without cancelling a disk read IPC", async () => {
  const pending = deferred<{ status: "unverified" }>(), ctx = context();
  vi.mocked(invoke).mockReturnValue(pending.promise);
  const task = new MusicService().accountStatus("netease", ctx);
  ctx.scope.cancel(); pending.resolve({ status: "unverified" });
  await expect(task).rejects.toBeInstanceOf(RequestCancelled);
  expect(invoke).toHaveBeenCalledOnce();
  expect(invoke).toHaveBeenCalledWith("music_account_status", { platform: "netease" });
});

it("filters stale account reads per platform after successful commits", async () => {
  const old = deferred<{ status: "unverified" }>(), other = deferred<{ status: "unverified" }>(), service = new MusicService();
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_account_status"
    ? args?.platform === "netease" ? old.promise : other.promise : Promise.resolve());
  const first = service.accountStatus("netease"), second = service.accountStatus("kugou");
  await service.clearAccount("netease");
  old.resolve({ status: "unverified" }); other.resolve({ status: "unverified" });
  await expect(first).rejects.toBeInstanceOf(RequestCancelled);
  expect(await second).toEqual({ status: "unverified" });
});

it("does not invalidate account reads when credential commit fails", async () => {
  const old = deferred<{ status: "unverified" }>(), service = new MusicService();
  vi.mocked(invoke).mockImplementation(name => name === "music_account_status" ? old.promise : Promise.reject("disk full"));
  const task = service.accountStatus("netease");
  await expect(service.clearAccount("netease")).rejects.toMatchObject({ kind: "storage" });
  old.resolve({ status: "unverified" });
  expect(await task).toEqual({ status: "unverified" });
});

it("discards old-account playlist results after credentials change", async () => {
  const old = deferred<Array<{ id: number; name: string; trackCount: number }>>(), service = new MusicService();
  vi.mocked(invoke).mockImplementation(name => name === "music_my_playlists" ? old.promise : Promise.resolve());
  const task = service.playlists("netease", context());
  await service.saveAccount("netease", "test-only");
  old.resolve([{ id: 12, name: "旧歌单", trackCount: 0 }]);
  await expect(task).rejects.toBeInstanceOf(RequestCancelled);
});

it("suppresses old URL rejection without starting a fallback under new credentials", async () => {
  let reject!: (error: unknown) => void;
  const old = new Promise<string>((_, no) => { reject = no; }), service = new MusicService();
  vi.mocked(invoke).mockImplementation(name => name === "music_play_url" ? old : Promise.resolve());
  const task = service.resolvePlayback(track("kugou"), context());
  await service.clearAccount("netease"); reject("old network failure");
  await expect(task).rejects.toBeInstanceOf(RequestCancelled);
  expect(vi.mocked(invoke).mock.calls.map(call => call[0])).toEqual(["music_play_url", "set_music_cookie"]);
});

it("uses explicit adapter clear and trims account writes", async () => {
  vi.mocked(invoke).mockResolvedValue(undefined);
  const service = new MusicService(), clear = vi.spyOn(service.adapter("netease"), "clearAccount");
  await service.saveAccount("netease", "  test-only  ");
  expect(invoke).toHaveBeenLastCalledWith("set_music_cookie", { platform: "netease", cookie: "test-only" });
  await service.clearAccount("netease");
  expect(clear).toHaveBeenCalledOnce();
  expect(invoke).toHaveBeenLastCalledWith("set_music_cookie", { platform: "netease", cookie: "" });
});

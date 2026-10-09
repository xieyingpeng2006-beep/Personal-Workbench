import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { RequestCancelled, RequestScope } from "../src/lib/requests";
import { musicContext } from "../src/lib/music/context";
import { localLyricMatch, MusicService } from "../src/lib/music/service";
import { LocalLyricCache } from "../src/lib/music/lyricCache";
import type { Track } from "../src/lib/music/types";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const wanted: Track = { ref: { source: "local", libraryTrackId: "library-uuid" }, title: "中文 歌曲", artists: ["甲、乙"], durationMs: 180000, access: "public" };
const remote: Track = { ...wanted, ref: { source: "netease", sourceTrackId: "remote" }, artists: ["甲", "乙"] };
const ctx = () => { const scope = new RequestScope(); return musicContext(scope, scope.start()); };
const lyric = "[00:00]网易云歌词\n[00:02]第二行";
function deferred<T>() { let resolve!: (value: T) => void, reject!: (reason: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
beforeEach(() => {
  vi.restoreAllMocks(); localStorage.removeItem("wb_local_lyric_cache_v1");
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(name => Promise.resolve(name === "library_lyric" ? { status: "none", lrc: "" }
    : name === "music_search" ? [{ source: "netease", id: "remote", name: wanted.title, artist: "甲/乙", duration_ms: 180000 }]
    : name === "music_lyric" ? lyric : undefined));
});

it("checks local LRC first, matches remote lyrics, and persists a bounded cache across service instances", async () => {
  const service = new MusicService();
  expect(await service.lyrics(wanted, ctx())).toEqual({ status: "available", lrc: lyric });
  expect(invoke).toHaveBeenCalledWith("music_search", expect.objectContaining({ source: "netease", keyword: wanted.title }));
  expect(invoke).toHaveBeenCalledWith("music_lyric", expect.objectContaining({ source: "netease", id: "remote" }));
  vi.mocked(invoke).mockClear();
  expect(await new MusicService().lyrics(wanted, ctx())).toEqual({ status: "available", lrc: lyric });
  expect(vi.mocked(invoke).mock.calls.map(([name]) => name)).toEqual(["library_lyric"]);
  vi.mocked(invoke).mockResolvedValue({ status: "available", lrc: "[00:00]后加本地歌词" });
  expect((await service.lyrics(wanted, ctx())).lrc).toContain("后加本地歌词");
});

it("rejects unrelated artists, versions, duration mismatches and ambiguous title-only hits", () => {
  expect(localLyricMatch(wanted, [remote])).toEqual(remote);
  expect(localLyricMatch(wanted, [{ ...remote, title: wanted.title + " (Live)" }])).toBeUndefined();
  expect(localLyricMatch(wanted, [{ ...remote, artists: ["丙"] }])).toBeUndefined();
  expect(localLyricMatch(wanted, [{ ...remote, durationMs: 240000 }])).toBeUndefined();
  const other = { ...remote, ref: { source: "netease" as const, sourceTrackId: "other" } };
  expect(localLyricMatch({ ...wanted, artists: [], durationMs: null }, [remote, other])).toBeUndefined();
  expect(localLyricMatch({ ...wanted, artists: [], durationMs: null }, [remote, remote])).toEqual(remote);
  expect(localLyricMatch({ ...wanted, title: "中文 歌曲 - 甲", artists: [] }, [remote])).toEqual(remote);
});

it("briefly caches a genuine empty match, but retries after its TTL and never requests unrelated lyrics", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000), service = new MusicService();
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_search" ? Promise.resolve([]) : calls(name, args));
  expect(await service.lyrics(wanted, ctx())).toEqual({ status: "none", lrc: "" });
  await service.lyrics(wanted, ctx());
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_search").map(([, args]) => args?.keyword))
    .toEqual([wanted.title, `${wanted.title} ${wanted.artists.join(" ")}`]);
  expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "music_lyric")).toBe(false);
  clock.mockReturnValue(61_001); await service.lyrics(wanted, ctx());
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_search")).toHaveLength(4);
});

it("local permission failures do not trigger online search and online failures are not cached", async () => {
  const service = new MusicService(), calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockRejectedValueOnce("[permission] 歌词路径错误");
  await expect(service.lyrics(wanted, ctx())).rejects.toMatchObject({ kind: "permission" });
  expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "music_search")).toBe(false);
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_search" ? Promise.reject("[timeout] 搜索超时") : calls(name, args));
  await expect(service.lyrics(wanted, ctx())).rejects.toMatchObject({ kind: "timeout" });
  await expect(service.lyrics(wanted, ctx())).rejects.toMatchObject({ kind: "timeout" });
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_search")).toHaveLength(2);
  expect(localStorage.getItem("wb_local_lyric_cache_v1")).toBeNull();
});

it("cancelled remote lyrics cannot populate the cache or affect a newer song", async () => {
  const late = deferred<string>(), context = ctx(), service = new MusicService();
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_lyric" ? late.promise : calls(name, args));
  const task = service.lyrics(wanted, context);
  for (let i = 0; i < 30; i++) await Promise.resolve();
  expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "music_lyric")).toBe(true);
  context.scope.cancel(); late.resolve(lyric);
  await expect(task).rejects.toBeInstanceOf(RequestCancelled);
  expect(localStorage.getItem("wb_local_lyric_cache_v1")).toBeNull();
});

it("successful Netease account commits invalidate cached lyrics and old-account results", async () => {
  const service = new MusicService(); await service.lyrics(wanted, ctx());
  await service.clearAccount("netease");
  expect(localStorage.getItem("wb_local_lyric_cache_v1")).toBeNull();
  const late = deferred<string>(), calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_lyric" ? late.promise : calls(name, args));
  const task = service.lyrics(wanted, ctx());
  for (let i = 0; i < 30; i++) await Promise.resolve();
  await service.clearAccount("netease"); late.resolve(lyric);
  await expect(task).rejects.toBeInstanceOf(RequestCancelled);
  expect(localStorage.getItem("wb_local_lyric_cache_v1")).toBeNull();
});

it("expires remote cache, treats metadata changes as a new key, and bounds entry count and total text", () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000), cache = new LocalLyricCache(), key = cache.key(wanted);
  cache.set(key, lyric); expect(cache.get(key)).toBe(lyric);
  expect(cache.get(cache.key({ ...wanted, title: "另一首" }))).toBeUndefined();
  clock.mockReturnValue(1000 + 7 * 24 * 60 * 60 * 1000); expect(cache.get(key)).toBeUndefined();
  for (let i = 0; i < 70; i++) cache.set(String(i), "[00:00]" + "字".repeat(40_000));
  const stored = localStorage.getItem("wb_local_lyric_cache_v1")!;
  expect(stored.length).toBeLessThanOrEqual(1_000_000);
  expect(JSON.parse(stored).length).toBeLessThanOrEqual(64);
});

it("corrupt or quota-blocked lyric cache never prevents lyrics from loading", async () => {
  localStorage.setItem("wb_local_lyric_cache_v1", "broken JSON");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
  expect((await new MusicService().lyrics(wanted, ctx())).lrc).toBe(lyric);
});

it("Good Things matches NINE PERCENT with a 40ms duration difference", async () => {
  const song = { ...wanted, title: "Good Things", artists: ["NINE PERCENT"], durationMs: 299389 };
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_search" ? Promise.resolve([
    { source: "netease", id: "2106744532", name: "Good Things", artist: "NINE PERCENT", duration_ms: 299349 },
    { source: "netease", id: "cover", name: "Good Things", artist: "其他歌手", duration_ms: 299349 },
  ]) : calls(name, args));
  expect((await new MusicService().lyrics(song, ctx())).lrc).toBe(lyric);
  expect(invoke).toHaveBeenCalledWith("music_lyric", expect.objectContaining({ id: "2106744532" }));
});

it("retries with title and artist when title-only results lack the correct song", async () => {
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_search" && args?.keyword === wanted.title
    ? Promise.resolve([]) : calls(name, args));
  expect((await new MusicService().lyrics(wanted, ctx())).lrc).toBe(lyric);
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_search").map(([, args]) => args?.keyword))
    .toEqual([wanted.title, `${wanted.title} ${wanted.artists.join(" ")}`]);
});

it("cleans punctuation and descriptive brackets without accepting live, cover or wrong-artist versions", async () => {
  const song = { ...wanted, title: "Good Things（好事情）!", artists: ["NINE PERCENT"] };
  const candidate = { ...remote, title: "Good Things", artists: ["NINE PERCENT"] };
  expect(localLyricMatch(song, [candidate], true)).toEqual(candidate);
  expect(localLyricMatch(song, [{ ...candidate, title: "Good Things (Live)" }], true)).toBeUndefined();
  expect(localLyricMatch(song, [{ ...candidate, title: "Good Things（翻唱版）" }], true)).toBeUndefined();
  expect(localLyricMatch(song, [{ ...candidate, artists: ["其他人"] }], true)).toBeUndefined();
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_search" ? Promise.resolve(args?.keyword === "Good Things"
    ? [{ source: "netease", id: "matched", name: "Good Things", artist: "NINE PERCENT", duration_ms: 180000 }] : []) : calls(name, args));
  expect((await new MusicService().lyrics(song, ctx())).lrc).toBe(lyric);
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_search").map(([, args]) => args?.keyword))
    .toEqual([song.title, `${song.title} NINE PERCENT`, "Good Things"]);
});

it("manual retry bypasses both empty and positive caches while still preferring local LRC", async () => {
  const service = new MusicService(), calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_search" ? Promise.resolve([]) : calls(name, args));
  expect((await service.lyrics(wanted, ctx())).status).toBe("none");
  vi.mocked(invoke).mockImplementation(calls);
  expect((await service.lyrics(wanted, ctx(), { force: true })).lrc).toBe(lyric);
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_lyric" ? Promise.resolve("[00:00]更新的歌词") : calls(name, args));
  expect((await service.lyrics(wanted, ctx())).lrc).toBe(lyric);
  expect((await service.lyrics(wanted, ctx(), { force: true })).lrc).toContain("更新的歌词");
  vi.mocked(invoke).mockResolvedValue({ status: "available", lrc: "[00:00]本地优先" });
  vi.mocked(invoke).mockClear();
  expect((await service.lyrics(wanted, ctx(), { force: true })).lrc).toContain("本地优先");
  expect(vi.mocked(invoke).mock.calls.map(([name]) => name)).toEqual(["library_lyric"]);
});

it("405 degrades only local matching, enforces cooldown even for manual retry, and leaves search/playback available", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000), service = new MusicService();
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_lyric" ? Promise.reject("[upstream_rejected] 网易云服务拒绝（code 405）")
    : name === "music_play_url" ? Promise.resolve("https://audio") : calls(name, args));
  expect(await service.lyrics(wanted, ctx())).toMatchObject({ status: "none", lrc: "", notice: expect.stringContaining("暂无匹配歌词"), retryAt: 61000 });
  const searchCount = vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_search").length;
  expect((await service.lyrics({ ...wanted, ref: { source: "local", libraryTrackId: "another" } }, ctx(), { force: true })).retryAt).toBe(61000);
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_search")).toHaveLength(searchCount);
  expect((await service.search("netease", wanted.title, ctx())).items).toHaveLength(1);
  expect((await service.resolvePlayback(remote, ctx())).url).toBe("https://audio");
  await expect(service.lyrics(remote, ctx())).rejects.toMatchObject({ kind: "upstream_rejected" });
  expect(localStorage.getItem("wb_local_lyric_cache_v1")).toBeNull();
  clock.mockReturnValue(61001); vi.mocked(invoke).mockImplementation(calls);
  expect((await service.lyrics(wanted, ctx(), { force: true })).lrc).toBe(lyric);
});

it("local files and successful account commits take precedence over remote cooldown", async () => {
  const service = new MusicService(), calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_search" ? Promise.reject("[permission] 请求拒绝") : calls(name, args));
  expect((await service.lyrics(wanted, ctx())).status).toBe("none");
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_lyric" ? Promise.resolve({ status: "available", lrc: "[00:00]本地歌词" }) : calls(name, args));
  expect((await service.lyrics(wanted, ctx(), { force: true })).lrc).toContain("本地歌词");
  vi.mocked(invoke).mockImplementation(calls);
  await service.clearAccount("netease");
  expect((await service.lyrics(wanted, ctx(), { force: true })).lrc).toBe(lyric);
});

it("bounds concurrent background matching without cancelling the independent main search", async () => {
  const service = new MusicService(), first = deferred<string>(), firstContext = ctx();
  const calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_lyric" ? first.promise : calls(name, args));
  const task = service.lyrics(wanted, firstContext);
  for (let i = 0; i < 30; i++) await Promise.resolve();
  expect((await service.lyrics(wanted, ctx(), { force: true })).notice).toContain("正在匹配");
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_lyric")).toHaveLength(1);
  expect((await service.search("netease", wanted.title, ctx())).items).toHaveLength(1);
  firstContext.scope.cancel(); first.resolve(lyric);
  await expect(task).rejects.toBeInstanceOf(RequestCancelled);
  vi.mocked(invoke).mockImplementation(calls);
  expect((await service.lyrics(wanted, ctx())).lrc).toBe(lyric);
});

it("an old-account rejection cannot install a cooldown for the new account", async () => {
  const service = new MusicService(), late = deferred<string>(), calls = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_lyric" ? late.promise : calls(name, args));
  const task = service.lyrics(wanted, ctx());
  for (let i = 0; i < 30; i++) await Promise.resolve();
  await service.clearAccount("netease");
  late.reject("[upstream_rejected] 网易云服务拒绝（code 405）");
  await expect(task).rejects.toBeInstanceOf(RequestCancelled);
  vi.mocked(invoke).mockImplementation(calls);
  expect((await service.lyrics(wanted, ctx(), { force: true })).lrc).toBe(lyric);
});

import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { RequestScope } from "../src/lib/requests";
import { musicContext } from "../src/lib/music/context";
import { MusicService } from "../src/lib/music/service";
import { LocalLyricCache } from "../src/lib/music/lyricCache";
import { LyricStore, lyricStore } from "../src/lib/music/lyricStore";
import { parseLrc } from "../src/lib/music/lrc";
import type { MusicSourceAdapter, Track } from "../src/lib/music/types";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../src/lib/db", () => ({ isDbReady: () => true }));
const wanted: Track = { ref: { source:"local", libraryTrackId:"local" }, title:"歌名", artists:["歌手"], durationMs:180000, access:"public" };
const remote: Track = { ...wanted, ref:{source:"netease",sourceTrackId:"remote"} };
const lrc = "[00:00]歌词\n[00:10]下一句";
const none = { status:"none" as const, lrc:"" as const };
const ctx = () => { const scope = new RequestScope(); return musicContext(scope, scope.start()); };
function adapters() {
  const local: MusicSourceAdapter = { id:"local", capabilities:{ search:"supported",playback:"supported",lyrics:"supported",account:"supported",playlists:"supported" },
    search:vi.fn(async () => ({items:[]})), lyrics:vi.fn(async () => none), resolvePlayback:vi.fn(), accountStatus:vi.fn(), saveAccount:vi.fn(async () => {}), clearAccount:vi.fn(async () => {}) };
  const netease: MusicSourceAdapter = { ...local, id:"netease", search:vi.fn(async () => ({items:[remote]})), lyrics:vi.fn(async () => ({status:"available",lrc})) };
  return { local, netease, service:new MusicService([local,netease]) };
}
function deferred<T>() { let resolve!: (v:T)=>void; const promise=new Promise<T>(yes=>{resolve=yes;}); return {promise,resolve}; }
beforeEach(() => {
  localStorage.clear(); vi.resetAllMocks();
  vi.mocked(invoke).mockImplementation(command => Promise.resolve(command === "lyric_state" ? { binding:null,cache:null,generation:0 } : command === "lyric_cache_put" ? true : undefined));
});
it("filters empty interlude markers while preserving real ellipses, repeated timestamps and zero-time lyrics", () => {
  expect(parseLrc("[00:00]开始\n[00:04]...\n[00:08] … … \n[00:10]\n[00:15][00:20.25]等你…\n[00:99]非法时间"))
    .toEqual([{time:0,text:"开始"},{time:15,text:"等你…"},{time:20.25,text:"等你…"}]);
});
it("applies a file-wide LRC offset and the song calibration to the displayed and seekable cues", () => {
  const lyrics = "[00:02.10][00:01.05]<00:01.05>同一句\r\n[00:00.25]开头\r\n[OFFSET: +500]";
  expect(parseLrc(lyrics, 100)).toEqual([
    { time: 0, text: "开头" },
    { time: .65, text: "同一句" },
    { time: 1.7, text: "同一句" },
  ]);
  expect(parseLrc("[offset:-500]\n[00:01]下一句")).toEqual([{ time: 1.5, text: "下一句" }]);
});
it("manual binding is used after a fresh local lookup finds no lyrics", async () => {
  const {service,local,netease}=adapters();
  vi.mocked(invoke).mockResolvedValue({binding:{kind:"imported_lrc",lrc},cache:null,generation:0});
  expect((await service.lyrics(wanted,ctx())).lrc).toBe(lrc);
  expect(local.lyrics).toHaveBeenCalledOnce(); expect(netease.search).not.toHaveBeenCalled();
});
it("fresh local lyrics remain available when binding storage is unavailable", async () => {
  const {service,local,netease}=adapters();
  vi.mocked(invoke).mockRejectedValue(Error("cache unavailable"));
  vi.mocked(local.lyrics).mockResolvedValueOnce({status:"available",lrc:"[00:00]新外挂"}).mockResolvedValueOnce({status:"available",lrc:"[00:00]修改后"});
  expect((await service.lyrics(wanted,ctx())).lrc).toContain("新外挂");
  expect((await service.lyrics(wanted,ctx(),{force:true})).lrc).toContain("修改后");
  expect(local.lyrics).toHaveBeenCalledTimes(2); expect(invoke).toHaveBeenCalledTimes(2); expect(netease.search).not.toHaveBeenCalled();
});
it("same-name local LRC wins over SQLite automatic cache and metadata changes are sent to storage", async () => {
  const {service,local,netease}=adapters();
  vi.mocked(local.lyrics).mockResolvedValue({status:"available",lrc:"[00:00]本地"});
  vi.mocked(invoke).mockResolvedValue({binding:null,cache:{lrc,expires_at:Date.now()+1000},generation:0});
  expect((await service.lyrics(wanted,ctx())).lrc).toContain("本地"); expect(netease.search).not.toHaveBeenCalled();
  expect(invoke).toHaveBeenCalledWith("lyric_state", expect.anything());
  vi.mocked(local.lyrics).mockResolvedValue(none);
  await service.lyrics(wanted,ctx());
  expect(invoke).toHaveBeenCalledWith("lyric_state",expect.objectContaining({metadataKey:JSON.stringify([wanted.title,wanted.artists,wanted.durationMs])}));
});
it("SQLite cache is reused after a genuine missing original lyric without a search", async () => {
  const {service,local,netease}=adapters();
  vi.mocked(invoke).mockResolvedValue({binding:null,cache:{lrc,expires_at:Date.now()+1000},generation:2});
  expect(await service.lyrics(wanted,ctx())).toEqual({status:"available",lrc});
  expect(local.lyrics).toHaveBeenCalledOnce(); expect(netease.search).not.toHaveBeenCalled();
});
it("missing Netease lyrics search title plus artist and persist only a unique compatible candidate", async () => {
  const {service,netease}=adapters(); const online: Track={...wanted,ref:{source:"netease",sourceTrackId:"original"}};
  vi.mocked(netease.lyrics).mockImplementation(async ref => ref.source!=="local" && ref.sourceTrackId==="original" ? none : {status:"available",lrc});
  expect((await service.lyrics(online,ctx())).lrc).toBe(lrc);
  expect(netease.search).toHaveBeenCalledWith("歌名 歌手",expect.anything());
  expect(invoke).toHaveBeenCalledWith("lyric_cache_put",expect.objectContaining({row:expect.objectContaining({generation:0,matched:{source:"netease",id:"remote"}})}));
});
it("ambiguous, wrong-version or wrong-duration candidates never bind automatically", async () => {
  const {service,netease}=adapters();
  vi.mocked(netease.search).mockResolvedValue({items:[remote,{...remote,ref:{source:"netease",sourceTrackId:"duplicate"}}]});
  expect((await service.lyrics(wanted,ctx())).status).toBe("none"); expect(netease.lyrics).not.toHaveBeenCalled();
  expect(vi.mocked(invoke).mock.calls.some(([command])=>command==="lyric_cache_put")).toBe(false);
});
it("cache write failure leaves fetched lyrics available and retains the legacy entry for retry", async () => {
  const cache=new LocalLyricCache(); cache.set(cache.key(wanted),lrc);
  const {service}=adapters(); const previous=vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command,args)=>command==="lyric_cache_put" ? Promise.reject("[storage] disk full") : previous(command,args));
  expect((await service.lyrics(wanted,ctx())).lrc).toBe(lrc);
  expect(localStorage.getItem("wb_local_lyric_cache_v1")).toContain("歌词");
});
it("legacy cache is removed only after its original expiry is successfully migrated to SQLite", async () => {
  const cache=new LocalLyricCache(); cache.set(cache.key(wanted),lrc); const expiry=cache.entry(cache.key(wanted))!.expires;
  const {service}=adapters(); await service.lyrics(wanted,ctx());
  expect(invoke).toHaveBeenCalledWith("lyric_cache_put",expect.objectContaining({row:expect.objectContaining({expires_at:expiry})}));
  expect(localStorage.getItem("wb_local_lyric_cache_v1")).toBe("[]");
});
it("cancelled or old-account network results cannot populate the persistent cache", async () => {
  const {service,netease}=adapters(), pending=deferred<{status:"available";lrc:string}>(), context=ctx();
  vi.mocked(netease.lyrics).mockReturnValue(pending.promise);
  const task=service.lyrics(wanted,context); await vi.waitFor(()=>expect(netease.lyrics).toHaveBeenCalled());
  await service.clearAccount("netease"); pending.resolve({status:"available",lrc});
  await expect(task).rejects.toThrow("请求已取消");
  expect(vi.mocked(invoke).mock.calls.some(([command])=>command==="lyric_cache_put")).toBe(false);
});
it("failed account-cache reset persists a retry marker and blocks stale cache reads until retry succeeds", async () => {
  const store=new LyricStore(); const previous=vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command,args)=>command==="lyric_cache_clear" ? Promise.reject("disk full") : previous(command,args));
  await expect(store.invalidate()).rejects.toBe("disk full"); expect(localStorage.getItem("wb_lyric_cache_reset_pending")).toBe("1");
  await expect(store.read(wanted,"key",ctx())).rejects.toBe("disk full");
  expect(vi.mocked(invoke).mock.calls.some(([command])=>command==="lyric_state")).toBe(false);
  vi.mocked(invoke).mockImplementation(previous); await store.read(wanted,"key",ctx());
  expect(localStorage.getItem("wb_lyric_cache_reset_pending")).toBeNull();
});
it("cancellation before cache submission sends no write and explicit bindings are separate commits", async () => {
  const context=ctx(); context.scope.cancel();
  await expect(lyricStore.put(wanted,"key",remote.ref,lrc,0,context)).rejects.toThrow("请求已取消");
  expect(vi.mocked(invoke).mock.calls.some(([command])=>command==="lyric_cache_put")).toBe(false);
  await lyricStore.bind(wanted.ref,{kind:"imported_lrc",lrc,selected_source:null,selected_id:null});
  expect(invoke).toHaveBeenCalledWith("lyric_bind",expect.objectContaining({target:{source:"local",id:"local"}}));
});

it("uses a manual binding even with a local LRC and falls back after reset", async () => {
  const {service,local}=adapters();
  vi.mocked(local.lyrics).mockResolvedValue({status:"available",lrc:"[00:00]磁盘"});
  vi.mocked(invoke).mockResolvedValueOnce({binding:{kind:"imported_lrc",lrc},cache:null,generation:1})
    .mockResolvedValue({binding:null,cache:null,generation:2});
  expect((await service.lyrics(wanted,ctx(),{force:true})).lrc).toBe(lrc);
  expect((await service.lyrics(wanted,ctx())).lrc).toContain("磁盘");
});

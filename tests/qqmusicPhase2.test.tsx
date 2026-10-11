import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { RequestScope } from "../src/lib/requests";
import { musicContext } from "../src/lib/music/context";
import type { Song, SourceId } from "../src/lib/music/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 120; paused = true; ended = false; error = null;
  removeAttribute() { this.src = ""; }
  load() { this.currentTime = 0; }
  play = vi.fn(async () => { this.paused = false; this.dispatchEvent(new Event("play")); });
  pause() { this.paused = true; this.dispatchEvent(new Event("pause")); }
}
const song = (source: SourceId): Song => ({ source, id: "same", name: `${source}歌曲`, artist: "歌手", album: "专辑", pic: "", durationMs: 120000 });
const context = () => { const scope = new RequestScope(); return musicContext(scope, scope.start()); };
beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks(); vi.stubGlobal("Audio", AudioStub);
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "music_play_url") return `https://audio/${args?.source}`;
    if (command === "music_lyric") return "[00:00]QQ歌词";
    if (command === "music_search") return [song(args?.source as SourceId)];
    return false;
  });
});
afterEach(async () => { cleanup(); (await import("../src/lib/player")).player.dispose(); vi.unstubAllGlobals(); });

it("routes QQ search, lyric and URL through independent cancellable IPC and separates same-ID cache entries", async () => {
  const { MusicService } = await import("../src/lib/music/service");
  const { fromSong } = await import("../src/lib/music/bridge");
  const service = new MusicService(), ctx = context();
  const qq = (await service.search("qqmusic", "关键词", ctx)).items[0];
  expect(qq.ref).toEqual({ source: "qqmusic", sourceTrackId: "same" });
  expect(await service.lyrics(qq, ctx)).toEqual({ status: "available", lrc: "[00:00]QQ歌词" });
  expect((await service.resolvePlayback(qq, ctx)).url).toBe("https://audio/qqmusic");
  expect((await service.resolvePlayback(fromSong(song("netease")), ctx)).url).toBe("https://audio/netease");
  const calls = vi.mocked(invoke).mock.calls.filter(([name]) => name.startsWith("music_"));
  expect(calls.slice(0,3).map(([name,args]) => [name,args?.source])).toEqual([["music_search","qqmusic"],["music_lyric","qqmusic"],["music_play_url","qqmusic"]]);
  expect(new Set(calls.map(([,args]) => args?.requestId)).size).toBe(4);
  expect(service.cached(qq)?.requestedRef.source).toBe("qqmusic");
  expect(service.adapter("qqmusic").capabilities).toMatchObject({ playback: "best_effort", lyrics: "supported", playlists: "unsupported" });
});

it("rejects mixed-source QQ results and empty URLs without fallback or caching failure", async () => {
  const { MusicService } = await import("../src/lib/music/service");
  const { fromSong } = await import("../src/lib/music/bridge");
  const service = new MusicService(), qq = fromSong(song("qqmusic"));
  vi.mocked(invoke).mockResolvedValueOnce([song("netease")]);
  await expect(service.search("qqmusic", "歌", context())).rejects.toMatchObject({ kind: "invalid_response" });
  for (const empty of ["", "   ", null]) {
    vi.mocked(invoke).mockResolvedValueOnce(empty);
    await expect(service.resolvePlayback(qq, context())).rejects.toMatchObject({ kind: "unavailable", message: "该歌曲暂无版权/需VIP，或解析失败" });
    expect(service.cached(qq)).toBeUndefined();
  }
  expect(vi.mocked(invoke).mock.calls).toHaveLength(4);
  expect((await service.resolvePlayback(qq, context())).requestedRef).toEqual(qq.ref);
});

it("cancels late QQ search results using the original request scope", async () => {
  const { MusicService } = await import("../src/lib/music/service");
  let finish!: (value: Song[]) => void;
  vi.mocked(invoke).mockReturnValueOnce(new Promise<Song[]>(resolve => { finish = resolve; }));
  const ctx = context(), task = new MusicService().search("qqmusic", "旧词", ctx);
  ctx.scope.cancel(); finish([song("qqmusic")]);
  await expect(task).rejects.toMatchObject({ message: "请求已取消" });
  expect(invoke).toHaveBeenCalledWith("cancel_request", expect.objectContaining({ requestId: expect.any(String) }));
});

it("keeps QQ queue controls and labels separate while preserving the playing Audio and seek", async () => {
  const { player } = await import("../src/lib/player");
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  await player.setQueue([song("netease")], 0);
  player.addToQueue(song("qqmusic")); player.addToQueue(song("kugou"));
  const audio = player.audio; audio.currentTime = 27;
  render(<MusicPlayer open onClose={() => {}} />); await act(async () => {});
  expect([...document.querySelectorAll(".mp-tabs > .mp-tab")].slice(0,4).map(el => el.textContent)).toEqual(["网易云","酷狗","QQ音乐","本地曲库"]);
  fireEvent.click(screen.getByText("QQ音乐")); fireEvent.click(screen.getByTitle("列表"));
  expect(screen.getByText("在线 · QQ音乐 · 播放队列（1）")).toBeTruthy();
  expect(document.querySelector(".mp-list-body")?.textContent).not.toContain("netease歌曲");
  fireEvent.click(screen.getByLabelText("清空在线 · QQ音乐队列"));
  expect(player.queueFor("qqmusic")).toHaveLength(0);
  expect(player.queueFor("kugou")).toHaveLength(1); expect(player.queueFor("netease")).toHaveLength(1);
  expect(player.audio).toBe(audio); expect(audio.currentTime).toBe(27); expect(audio.paused).toBe(false);
  player.addToQueue(song("qqmusic"));
  await act(async () => { await player.playAt(0, false, "qqmusic"); });
  expect(screen.getByLabelText("当前播放音源").textContent).toBe("在线 · QQ音乐");
});

it("preserves each tab's keyword/results/error and ignores late QQ results after a tab switch", async () => {
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  render(<MusicPlayer open onClose={() => {}} />); await act(async () => {});
  for (const label of ["网易云","酷狗","QQ音乐"]) {
    fireEvent.click(screen.getByText(label));
    fireEvent.change(screen.getByPlaceholderText(`搜索${label}歌曲…`), { target: { value: `${label}关键词` } });
    await act(async () => { fireEvent.click(screen.getByText("搜")); });
  }
  expect(screen.getByText("qqmusic歌曲")).toBeTruthy();
  vi.mocked(invoke).mockRejectedValueOnce("[service] 搜索接口受限，请稍后重试");
  await act(async () => { fireEvent.click(screen.getByText("搜")); });
  expect(screen.getByText(/搜索接口受限/)).toBeTruthy();
  fireEvent.click(screen.getByText("网易云"));
  expect((screen.getByPlaceholderText("搜索网易云歌曲…") as HTMLInputElement).value).toBe("网易云关键词");
  expect(screen.getByText("netease歌曲")).toBeTruthy(); expect(screen.queryByText(/搜索接口受限/)).toBeNull();
  fireEvent.click(screen.getByText("酷狗")); expect(screen.getByText("kugou歌曲")).toBeTruthy();
  fireEvent.click(screen.getByText("QQ音乐"));
  expect((screen.getByPlaceholderText("搜索QQ音乐歌曲…") as HTMLInputElement).value).toBe("QQ音乐关键词");
  expect(screen.getByText(/搜索接口受限/)).toBeTruthy(); expect(screen.getByText("qqmusic歌曲")).toBeTruthy();
  let finish!: (rows: Song[]) => void;
  vi.mocked(invoke).mockReturnValueOnce(new Promise<Song[]>(resolve => { finish = resolve; }));
  fireEvent.change(screen.getByPlaceholderText("搜索QQ音乐歌曲…"), { target: { value: "过期关键词" } });
  fireEvent.click(screen.getByText("搜")); fireEvent.click(screen.getByText("网易云"));
  await act(async () => { finish([{ ...song("qqmusic"), name: "过期结果" }]); });
  expect(screen.getByText("netease歌曲")).toBeTruthy(); expect(screen.queryByText("过期结果")).toBeNull();
  fireEvent.click(screen.getByText("QQ音乐")); expect(screen.queryByText("过期结果")).toBeNull();
});

it("restores an active QQ HMR snapshot without auto-playing and isolates the other queues", async () => {
  const { player, PlayerEngine } = await import("../src/lib/player");
  await player.setQueue([song("qqmusic"), { ...song("qqmusic"), id: "second" }], 1);
  player.addToQueue(song("netease")); player.addToQueue(song("kugou"));
  const old = player.audio; player.prepareReplacement();
  const fresh = PlayerEngine.create();
  expect(fresh.queueSource).toBe("qqmusic"); expect(fresh.index).toBe(1);
  expect(fresh.queueFor("qqmusic").map(row => row.id)).toEqual(["same","second"]);
  expect(fresh.queueFor("netease")).toEqual([song("netease")]);
  expect(fresh.queueFor("kugou")).toEqual([song("kugou")]);
  expect(fresh.audio).not.toBe(old); expect(old.paused).toBe(true); expect(old.src).toBe("");
  expect(fresh.audio.src).toBe(""); expect(fresh.audio.paused).toBe(true);
  expect((fresh.audio as unknown as AudioStub).play).not.toHaveBeenCalled();
  fresh.dispose();
});

it("upgrades a pre-QQ HMR queue snapshot without losing old queues", async () => {
  const key = Symbol.for("personal-workbench.player-queue-session");
  Object.assign(globalThis, { [key]: { queues: { netease: [song("netease")], kugou: [], local: [] }, indexes: { netease: 0, kugou: -1, local: -1 }, source: "netease" } });
  const { takeQueueSession } = await import("../src/lib/playerSession");
  const session = takeQueueSession();
  expect(session?.queues.qqmusic).toEqual([]); expect(session?.indexes.qqmusic).toBe(-1);
  expect(session?.queues.netease).toEqual([song("netease")]); expect(takeQueueSession()).toBeUndefined();
});

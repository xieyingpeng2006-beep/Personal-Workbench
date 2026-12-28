import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { Song } from "../src/lib/player";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 0; readyState = 1; paused = true; ended = false; error: { code: number } | null = null;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; this.ended = false; this.error = null; }
  play = vi.fn(async () => { this.paused = false; });
  pause() { this.paused = true; }
}
const song = (id: string, source = "netease"): Song => ({ id, source, name: id, artist: "artist", album: "", pic: "", durationMs: 0 });
const localSong = (id: string): Song => ({ ...song(id, "local"), localUrl: `blob:${id}` });
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
beforeEach(() => { vi.resetModules(); vi.resetAllMocks(); vi.stubGlobal("Audio", AudioStub); });
afterEach(async () => { (await import("../src/lib/player")).player.dispose(); vi.unstubAllGlobals(); });

describe("player request ordering", () => {
  it("never lets an old URL or finally overwrite a newer song", async () => {
    const old = deferred<string>(), latest = deferred<string>();
    vi.mocked(invoke).mockImplementation((name, args) => {
      if (name === "music_play_url") return (args as { id: string }).id === "a" ? old.promise : latest.promise;
      return Promise.resolve("");
    });
    const { player } = await import("../src/lib/player");
    const a = player.playSong(song("a")); const b = player.playSong(song("b"));
    old.resolve("old-url"); await a;
    expect(player.audio.src).toBe(""); expect(player.loading).toBe(true);
    latest.resolve("new-url"); await b;
    expect(player.audio.src).toBe("new-url"); expect(player.loading).toBe(false);
    expect(invoke).toHaveBeenCalledWith("cancel_request", expect.objectContaining({ requestId: expect.any(String) }));
  });

  it("ignores late lyrics and stale playback errors", async () => {
    const oldLyrics = deferred<string>(), oldPlay = deferred<void>();
    vi.mocked(invoke).mockImplementation((name, args) => {
      if (name === "music_play_url") return Promise.resolve((args as { id: string }).id);
      if (name === "music_lyric") return (args as { id: string }).id === "a" ? oldLyrics.promise : Promise.resolve("new lyrics");
      return Promise.resolve();
    });
    const { player } = await import("../src/lib/player");
    const audio = player.audio as unknown as AudioStub;
    audio.play.mockReturnValueOnce(oldPlay.promise);
    const a = player.playSong(song("a")); await flush();
    await player.playSong(song("b")); await flush();
    oldLyrics.resolve("old lyrics"); oldPlay.reject(new Error("old playback failure")); await a; await flush();
    expect(player.lyrics).toBe("new lyrics"); expect(player.audio.src).toBe("b"); expect(player.error).toBe("");
  });

  it("ignores an obsolete online request after switching to local playback", async () => {
    const old = deferred<string>();
    vi.mocked(invoke).mockImplementation((name) => name === "music_play_url" ? old.promise : Promise.resolve());
    const { player } = await import("../src/lib/player");
    const a = player.playSong(song("a", "netease"));
    await player.playSong({ ...song("local", "local"), localUrl: "blob:local" });
    old.reject(new Error("failed")); await a;
    expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "music_search")).toBe(false);
    expect(player.audio.src).toBe("blob:local"); expect(player.error).toBe("");
  });

  it("cancels pending playback without showing a failure", async () => {
    const pending = deferred<string>();
    vi.mocked(invoke).mockImplementation((name) => name === "music_play_url" ? pending.promise : Promise.resolve());
    const { player } = await import("../src/lib/player");
    const task = player.playSong(song("a")); player.toggle();
    expect(player.loading).toBe(false);
    pending.resolve("cancelled-url"); await task;
    expect(player.audio.src).toBe(""); expect(player.error).toBe("");
  });
});

describe("player reuse and URL cache", () => {
  it("merges same-song clicks while URL and audio start are pending", async () => {
    const url = deferred<string>(), start = deferred<void>();
    vi.mocked(invoke).mockImplementation((name) => name === "music_play_url" ? url.promise : Promise.resolve(""));
    const { player } = await import("../src/lib/player");
    const audio = player.audio as unknown as AudioStub;
    audio.play.mockReturnValueOnce(start.promise);
    player.queue = [song("a")];
    const first = player.playAt(0), second = player.playAt(0);
    expect(first).toBe(second);
    expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_play_url")).toHaveLength(1);
    url.resolve("a-url"); await flush();
    expect(player.playAt(0)).toBe(first);
    start.resolve(); await first;
    expect(audio.play).toHaveBeenCalledOnce();
    expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "cancel_request")).toBe(false);
  });

  it("reuses a cached URL across songs and refreshes it after expiration", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(0);
    vi.mocked(invoke).mockImplementation((name, args) => Promise.resolve(name === "music_play_url" ? String((args as { id: string }).id) : ""));
    const { player } = await import("../src/lib/player");
    await player.playSong(song("a")); await player.playSong(song("b")); await player.playSong(song("a"));
    expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_play_url")).toHaveLength(2);
    clock.mockReturnValue(60_001);
    await player.playSong(song("a"));
    expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_play_url")).toHaveLength(3);
  });

  it("drops failed playback URLs so retry resolves a fresh link", async () => {
    vi.mocked(invoke).mockImplementation((name) => Promise.resolve(name === "music_play_url" ? "url" : ""));
    const { player } = await import("../src/lib/player");
    (player.audio as unknown as AudioStub).play.mockRejectedValueOnce(new Error("media failed"));
    await player.playSong(song("a")); await player.playSong(song("a"));
    expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_play_url")).toHaveLength(2);
  });

  it("invalidates cached links on account change without pausing current audio", async () => {
    vi.mocked(invoke).mockImplementation((name) => Promise.resolve(name === "music_play_url" ? "url" : ""));
    const { player } = await import("../src/lib/player");
    await player.playSong(song("a")); player.invalidateUrls();
    expect(player.audio.paused).toBe(false);
    await player.playSong(song("a"));
    expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_play_url")).toHaveLength(2);
  });

  it("does not cache an account's in-flight response after account change", async () => {
    const old = deferred<string>();
    vi.mocked(invoke).mockImplementation((name) => name === "music_play_url" ? old.promise : Promise.resolve(""));
    const { player } = await import("../src/lib/player");
    const task = player.playSong(song("a")); player.invalidateUrls(); old.resolve("old-account-url"); await task;
    expect(player.audio.src).toBe("");
    vi.mocked(invoke).mockImplementation((name) => Promise.resolve(name === "music_play_url" ? "new-account-url" : ""));
    await player.playSong(song("a"));
    expect(player.audio.src).toBe("new-account-url");
  });

  it("pause and resume keep the media position without URL or lyric lookups", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(0);
    vi.mocked(invoke).mockImplementation((name) => Promise.resolve(name === "music_play_url" ? "url" : ""));
    const { player } = await import("../src/lib/player");
    await player.playSong(song("a")); await flush();
    const calls = vi.mocked(invoke).mock.calls.length;
    player.audio.currentTime = 37; player.toggle(); clock.mockReturnValue(90_000);
    player.toggle(); await flush();
    expect(player.audio.currentTime).toBe(37); expect(player.audio.paused).toBe(false);
    expect(invoke).toHaveBeenCalledTimes(calls);
  });

  it("resumes after autoplay rejection using the user's gesture and assigned media", async () => {
    vi.mocked(invoke).mockImplementation((name) => Promise.resolve(name === "music_play_url" ? "url" : ""));
    const { player } = await import("../src/lib/player");
    const audio = player.audio as unknown as AudioStub;
    audio.play.mockRejectedValueOnce(new DOMException("gesture required", "NotAllowedError"));
    await player.playSong(song("a")); await flush(); const calls = vi.mocked(invoke).mock.calls.length;
    player.toggle(); await flush();
    expect(audio.paused).toBe(false); expect(invoke).toHaveBeenCalledTimes(calls);
  });

  it("expired audio error invalidates its cached link", async () => {
    vi.mocked(invoke).mockImplementation((name) => Promise.resolve(name === "music_play_url" ? "url" : ""));
    const { player } = await import("../src/lib/player");
    await player.playSong(song("a"));
    (player.audio as unknown as AudioStub).error = { code: 2 };
    player.audio.dispatchEvent(new Event("error"));
    await player.playSong(song("a"));
    expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_play_url")).toHaveLength(2);
  });

  it("removing another queue item does not restart the current song", async () => {
    vi.mocked(invoke).mockImplementation((name) => Promise.resolve(name === "music_play_url" ? "url" : ""));
    const { player } = await import("../src/lib/player");
    await player.setQueue([song("a"), song("b")], 1);
    player.audio.currentTime = 20;
    const calls = vi.mocked(invoke).mock.calls.length;
    player.removeFromQueue(0);
    expect(player.index).toBe(0); expect(player.song?.id).toBe("b");
    expect(player.audio.currentTime).toBe(20); expect(invoke).toHaveBeenCalledTimes(calls);
  });

  it("single-song looping restarts using the cached link", async () => {
    vi.mocked(invoke).mockImplementation((name) => Promise.resolve(name === "music_play_url" ? "url" : ""));
    const { player } = await import("../src/lib/player");
    await player.setQueue([song("a")], 0);
    player.mode = "one";
    (player.audio as unknown as AudioStub).ended = true;
    (player.audio as unknown as AudioStub).paused = true;
    player.audio.dispatchEvent(new Event("ended")); await flush();
    expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_play_url")).toHaveLength(1);
    expect((player.audio as unknown as AudioStub).play).toHaveBeenCalledTimes(2);
  });
});

describe("source-isolated queues", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockImplementation(name => Promise.resolve(name === "music_play_url" ? "online-url" : ""));
  });

  it("keeps independent queues and advances only within the playing source", async () => {
    const { player } = await import("../src/lib/player");
    await player.setQueue([song("same"), song("online-next")], 0);
    const online = player.queueFor("netease");
    const audio = player.audio;
    await player.setQueue([localSong("same"), localSong("local-next")], 0);
    expect(player.queueFor("netease")).toBe(online);
    expect(player.queueFor("local").map(s => s.source)).toEqual(["local", "local"]);
    player.next(); await flush();
    expect(player.song?.id).toBe("local-next");
    expect(player.audio).toBe(audio);
    await player.playAt(1, false, "netease");
    expect(player.song?.id).toBe("online-next");
    expect(player.queueFor("local")).toHaveLength(2);
  });

  it("partitions legacy mixed input using TrackRef source and translates the selected index", async () => {
    const { player } = await import("../src/lib/player");
    await player.setQueue([localSong("first"), song("online"), localSong("second")], 2);
    expect(player.queue.map(s => s.id)).toEqual(["first", "second"]);
    expect(player.index).toBe(1);
    expect(player.song?.id).toBe("second");
    expect(player.queueFor("netease").map(s => s.id)).toEqual(["online"]);
  });

  it("adding, removing and clearing another source preserves current playback and position", async () => {
    const { player } = await import("../src/lib/player");
    await player.setQueue([song("online")], 0);
    player.audio.currentTime = 29;
    const media = player.audio.src;
    const calls = vi.mocked(invoke).mock.calls.length;
    player.addToQueue(localSong("a")); player.addToQueue(localSong("b"));
    player.removeFromQueue(0, "local");
    expect(player.queueFor("local").map(s => s.id)).toEqual(["b"]);
    player.clearQueue("local");
    expect(player.song?.id).toBe("online");
    expect(player.audio.src).toBe(media);
    expect(player.audio.currentTime).toBe(29);
    expect(player.audio.paused).toBe(false);
    expect(invoke).toHaveBeenCalledTimes(calls);
  });

  it("clearing the playing local queue stops only its media and retains the online queue", async () => {
    const { player } = await import("../src/lib/player");
    player.addToQueue(song("online"));
    await player.setQueue([localSong("local")], 0);
    player.clearQueue("local");
    expect(player.song).toBeNull();
    expect(player.audio.src).toBe("");
    expect(player.audio.paused).toBe(true);
    expect(player.queueFor("netease").map(s => s.id)).toEqual(["online"]);
  });
});

it("inserts at an exact queue position without interrupting playback or removing existing rows", async () => {
  const { player } = await import("../src/lib/player");
  const originals = ["first", "second", "third"].map(localSong);
  await player.setQueue(originals, 1);
  player.audio.currentTime = 12;

  expect(player.queueTrack(localSong("inserted"), 0)).toBe(0);
  expect(player.queue.map(row => row.id)).toEqual(["inserted", "first", "second", "third"]);
  expect(player.song?.id).toBe("second");
  expect(player.index).toBe(2);
  expect(player.audio.currentTime).toBe(12);

  expect(player.queueTrack(localSong("first"), 1)).toBe(1);
  expect(player.queue.map(row => row.id)).toEqual(["inserted", "first", "first", "second", "third"]);
  expect(() => player.queueTrack(localSong("out-of-range"), 6)).toThrow();
  expect(player.queue.map(row => row.id)).toEqual(["inserted", "first", "first", "second", "third"]);
});

it("plays a song inserted from another source as the next item and retains per-source queues", async () => {
  const { player } = await import("../src/lib/player");
  const local = localSong("same-id"), nextLocal = localSong("last"), online = song("same-id", "kugou");
  const qq = song("same-id", "qqmusic");
  await player.setQueue([local, nextLocal], 0);
  const play = vi.spyOn(player, "playSong").mockResolvedValue();
  player.addToQueue(song("existing", "kugou"));
  expect(player.queueTrack(online, 1, true)).toBe(1);
  expect(player.queueTrack(qq, 2, true)).toBe(2);
  expect(player.queue).toEqual([local, online, qq, nextLocal]);
  expect(player.song).toBe(local);
  expect(player.mixedQueue).toBe(true);
  await player.playAt(1);
  expect(play).toHaveBeenLastCalledWith(online, false);
  expect(player.queueSource).toBe("kugou");
  expect(player.queueFor("local")).toEqual([local, nextLocal]);
  expect(player.queueFor("kugou").map(song => song.id)).toEqual(["existing"]);
  player.next();
  expect(play).toHaveBeenLastCalledWith(qq, true);
  expect(player.queueSource).toBe("qqmusic");
  player.next();
  expect(play).toHaveBeenLastCalledWith(nextLocal, true);
  await player.playAt(0, false, "kugou");
  expect(player.song?.id).toBe("existing");
  player.addToCombinedQueue([qq, song("added", "netease")]);
  expect(player.song?.id).toBe("existing");
  expect(player.queueFor("mixed").map(song => [song.source, song.id])).toEqual([["local", "same-id"], ["kugou", "same-id"], ["qqmusic", "same-id"], ["local", "last"], ["netease", "added"]]);
  await player.playAt(2, false, "mixed");
  expect(play).toHaveBeenLastCalledWith(qq, false);
});

describe("playlist queue order", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockImplementation(name => Promise.resolve(name === "music_play_url" ? "playlist-url" : ""));
  });

  it("plays a mixed-source combined playlist from the clicked index in exact list order", async () => {
    const { player } = await import("../src/lib/player");
    const songs = [localSong("l1"), song("n2"), song("k3", "kugou"), localSong("l4"), song("q5", "qqmusic")];
    await player.playPlaylist(songs, 1, true);
    const play = vi.spyOn(player, "playSong").mockResolvedValue();
    expect(player.mixedQueue).toBe(true);
    expect(player.queue.map(song => [song.source, song.id])).toEqual(songs.map(song => [song.source, song.id]));
    expect(player.index).toBe(1);
    expect(player.song?.id).toBe("n2");
    expect(player.queueSource).toBe("netease");
    // 综合队列不污染任何分来源队列。
    expect((["netease", "kugou", "qqmusic", "local"] as const).map(source => player.queueFor(source).length)).toEqual([0, 0, 0, 0]);

    player.next(); await flush();
    expect(player.song?.id).toBe("k3"); expect(player.index).toBe(2);
    player.next(); await flush();
    expect(player.song?.id).toBe("l4"); expect(player.index).toBe(3);
    player.next(); await flush();
    expect(player.song?.id).toBe("q5"); expect(player.index).toBe(4);
    player.next(); await flush();
    expect(player.song?.id).toBe("l1"); expect(player.index).toBe(0);
    player.prev(); await flush();
    expect(player.song?.id).toBe("q5"); expect(player.index).toBe(4);
    player.prev(); await flush();
    expect(player.song?.id).toBe("l4"); expect(player.index).toBe(3);
    expect(play).toHaveBeenCalledTimes(6);
    expect(player.queue.map(song => song.id)).toEqual(["l1", "n2", "k3", "l4", "q5"]);
  });

  it("keeps a same-source combined playlist in the combined queue from any index", async () => {
    const { player } = await import("../src/lib/player");
    const songs = ["a", "b", "c", "d"].map(localSong);
    const play = vi.spyOn(player, "playSong").mockResolvedValue();
    await player.playPlaylist(songs, 2, true);
    expect(player.mixedQueue).toBe(true);
    expect(player.queue.map(song => song.id)).toEqual(["a", "b", "c", "d"]);
    expect(player.index).toBe(2);
    expect(player.song?.id).toBe("c");
    expect(player.queueFor("local")).toEqual([]);
    player.next(); await flush();
    expect(player.song?.id).toBe("d"); expect(player.index).toBe(3);
    player.next(); await flush();
    expect(player.song?.id).toBe("a"); expect(player.index).toBe(0);
    player.prev(); await flush();
    expect(player.song?.id).toBe("d"); expect(player.index).toBe(3);
    expect(play).toHaveBeenCalledTimes(4);
  });

  it("plays a single-source playlist in its per-source queue in order from the clicked track", async () => {
    const { player } = await import("../src/lib/player");
    const songs = ["a", "b", "c", "d"].map(localSong);
    vi.spyOn(player, "playSong").mockResolvedValue();
    await player.playPlaylist(songs, 1);
    expect(player.mixedQueue).toBe(false);
    expect(player.queue).toBe(player.queueFor("local"));
    expect(player.queue.map(song => song.id)).toEqual(["a", "b", "c", "d"]);
    expect(player.index).toBe(1);
    expect(player.song?.id).toBe("b");
    player.next(); await flush();
    expect(player.song?.id).toBe("c"); expect(player.index).toBe(2);
    player.prev(); await flush();
    expect(player.song?.id).toBe("b"); expect(player.index).toBe(1);
    player.prev(); await flush();
    expect(player.song?.id).toBe("a"); expect(player.index).toBe(0);
    player.prev(); await flush();
    expect(player.song?.id).toBe("d"); expect(player.index).toBe(3);
  });

  it("keeps the full order of a multi-source playlist even when it is not flagged combined", async () => {
    const { player } = await import("../src/lib/player");
    const songs = [localSong("l1"), song("n2"), localSong("l3"), song("k4", "kugou")];
    vi.spyOn(player, "playSong").mockResolvedValue();
    await player.playPlaylist(songs, 2);
    expect(player.mixedQueue).toBe(true);
    expect(player.queue.map(song => song.id)).toEqual(["l1", "n2", "l3", "k4"]);
    expect(player.index).toBe(2);
    expect(player.song?.id).toBe("l3");
    player.next(); await flush();
    expect(player.song?.id).toBe("k4"); expect(player.index).toBe(3);
    player.next(); await flush();
    expect(player.song?.id).toBe("l1"); expect(player.index).toBe(0);
    player.prev(); await flush();
    expect(player.song?.id).toBe("k4"); expect(player.index).toBe(3);
  });

  it("keeps the playing song and index aligned after reordering before, at or after the current row", async () => {
    const { player } = await import("../src/lib/player");
    const songs = [localSong("l1"), song("n2"), localSong("l3"), song("q4", "qqmusic")];
    const play = vi.spyOn(player, "playSong").mockResolvedValue();
    await player.playPlaylist(songs, 1, true);
    expect(player.song?.id).toBe("n2"); expect(player.index).toBe(1);

    // 把当前曲目之后的一首拖到当前曲目之前：当前索引后移，播放对象不变。
    player.moveQueueItem(3, 0);
    expect(player.queue.map(song => song.id)).toEqual(["q4", "l1", "n2", "l3"]);
    expect(player.index).toBe(2);
    expect(player.song?.id).toBe("n2");
    player.next(); await flush();
    expect(player.song?.id).toBe("l3"); expect(player.index).toBe(3);
    player.prev(); await flush();
    expect(player.song?.id).toBe("n2"); expect(player.index).toBe(2);

    // 拖走当前曲目：索引跟随歌曲移动到新位置。
    player.moveQueueItem(2, 0);
    expect(player.queue.map(song => song.id)).toEqual(["n2", "q4", "l1", "l3"]);
    expect(player.index).toBe(0);
    expect(player.song?.id).toBe("n2");
    player.next(); await flush();
    expect(player.song?.id).toBe("q4"); expect(player.index).toBe(1);
    player.prev(); await flush();
    expect(player.song?.id).toBe("n2"); expect(player.index).toBe(0);

    // 把当前曲目拖到它后面一行的位置：索引随之移动。
    player.moveQueueItem(0, 2);
    expect(player.queue.map(song => song.id)).toEqual(["q4", "l1", "n2", "l3"]);
    expect(player.index).toBe(2);
    expect(player.song?.id).toBe("n2");
    player.next(); await flush();
    expect(player.song?.id).toBe("l3"); expect(player.index).toBe(3);
    player.prev(); await flush();
    expect(player.song?.id).toBe("n2"); expect(player.index).toBe(2);

    // 原位移动是空操作，不改变队列引用。
    const before = player.queue;
    player.moveQueueItem(2, 2);
    expect(player.queue).toBe(before);
    expect(play).toHaveBeenCalledTimes(7);
  });

  it("shows the new active queue after another playlist starts while the old mixed queue remains switchable", async () => {
    const { player } = await import("../src/lib/player");
    await player.playPlaylist([localSong("old1"), song("old2")], 0, true);
    expect(player.mixedQueue).toBe(true);

    // 开始播放普通本地歌单：active 应切换到 local 队列，而不是残留的 mixed 快照。
    await player.playPlaylist(["a", "b", "c"].map(localSong), 1);
    expect(player.mixedQueue).toBe(false);
    expect(player.queue.map(song => song.id)).toEqual(["a", "b", "c"]);
    expect(player.index).toBe(1);
    expect(player.song?.id).toBe("b");
    expect(player.queueFor("mixed").map(song => song.id)).toEqual(["old1", "old2"]);

    // 再次从新的综合歌单起播时，综合队列被完整替换为最新列表，不保留旧项。
    const next = [song("n1"), localSong("n2"), song("n3")];
    await player.playPlaylist(next, 1, true);
    expect(player.mixedQueue).toBe(true);
    expect(player.queue.map(song => song.id)).toEqual(["n1", "n2", "n3"]);
    expect(player.index).toBe(1);
    expect(player.song?.id).toBe("n2");
  });
});

describe("playlist edit sync", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockImplementation(name => Promise.resolve(name === "music_play_url" ? "playlist-url" : ""));
  });

  it("applies a reorder, an addition and a removal before the current song without restarting audio", async () => {
    const { player } = await import("../src/lib/player");
    const songs = [localSong("a"), song("b"), localSong("c"), song("d")];
    await player.playPlaylist(songs, 1, true, "playlist-1");
    const audio = player.audio, source = audio.src;
    const play = vi.spyOn(player, "playSong").mockResolvedValue();
    const calls = vi.mocked(invoke).mock.calls.length;

    expect(player.syncActivePlaylist([songs[2], songs[0], songs[1], songs[3]], "playlist-1")).toBe(true);
    expect(player.queue.map(song => song.id)).toEqual(["c", "a", "b", "d"]);
    expect(player.index).toBe(2);
    expect(player.song?.id).toBe("b");

    expect(player.syncActivePlaylist([songs[2], songs[0], songs[1], songs[3], localSong("e")], "playlist-1")).toBe(true);
    expect(player.queue.map(song => song.id)).toEqual(["c", "a", "b", "d", "e"]);
    expect(player.index).toBe(2);

    expect(player.syncActivePlaylist([songs[1], songs[3], localSong("e")], "playlist-1")).toBe(true);
    expect(player.queue.map(song => song.id)).toEqual(["b", "d", "e"]);
    expect(player.index).toBe(0);
    expect(player.song?.id).toBe("b");

    expect(player.playSong).not.toHaveBeenCalled();
    expect(player.audio).toBe(audio);
    expect(player.audio.src).toBe(source);
    expect(vi.mocked(invoke).mock.calls.length).toBe(calls);
    player.next(); await flush();
    expect(player.song?.id).toBe("d"); expect(player.index).toBe(1);
    player.prev(); await flush();
    expect(player.song?.id).toBe("b"); expect(player.index).toBe(0);
    expect(play).toHaveBeenCalledTimes(2);
  });

  it("syncs a single-source playlist in its per-source queue without touching other queues", async () => {
    const { player } = await import("../src/lib/player");
    const songs = [localSong("a"), localSong("b"), localSong("c")];
    await player.playPlaylist(songs, 1, false, "local-list");
    player.addToQueue(song("online-only"));
    vi.spyOn(player, "playSong").mockResolvedValue();
    expect(player.syncActivePlaylist([songs[2], songs[0], songs[1]], "local-list")).toBe(true);
    expect(player.queue).toBe(player.queueFor("local"));
    expect(player.queue.map(song => song.id)).toEqual(["c", "a", "b"]);
    expect(player.index).toBe(2);
    expect(player.song?.id).toBe("b");
    expect(player.mixedQueue).toBe(false);
    expect(player.queueFor("netease").map(song => song.id)).toEqual(["online-only"]);
    expect(player.queueFor("mixed")).toEqual([]);
    player.next(); await flush();
    expect(player.song?.id).toBe("c"); expect(player.index).toBe(0);
  });

  it("refuses to overwrite a queue the user reordered, inserted into or whose current song left the playlist", async () => {
    const { player } = await import("../src/lib/player");
    const songs = [localSong("a"), song("b"), localSong("c")];
    await player.playPlaylist(songs, 0, true);

    // 队列已经被拖拽改序：歌单同步不得覆盖手动队列。
    player.moveQueueItem(2, 1);
    const reordered = player.queue;
    expect(player.syncActivePlaylist([songs[2], songs[1], songs[0]])).toBe(false);
    expect(player.queue).toBe(reordered);
    expect(player.queue.map(song => song.id)).toEqual(["a", "c", "b"]);
    expect(player.index).toBe(0);

    // 一次性插播进入队列后，队列已不是歌单原样快照。
    await player.playPlaylist(songs, 0, true);
    player.insertOneShot([song("x", "kugou")]);
    const inserted = player.queue;
    expect(player.syncActivePlaylist([songs[1], songs[2], songs[0]])).toBe(false);
    expect(player.queue).toBe(inserted);
    expect(player.queue.map(song => song.id)).toEqual(["a", "x", "b", "c"]);

    // 当前播放曲目被移出歌单：不静默切歌或停播，保持原队列。
    await player.playPlaylist(songs, 1, true);
    const snapshot = player.queue;
    expect(player.syncActivePlaylist([songs[0], songs[2]])).toBe(false);
    expect(player.queue).toBe(snapshot);
    expect(player.song?.id).toBe("b");
  });

  it("stops syncing once another playlist or a direct queue replaces the snapshot", async () => {
    const { player } = await import("../src/lib/player");
    const songs = [localSong("a"), localSong("b"), localSong("c")];
    await player.playPlaylist(songs, 1);
    const other = [song("n1"), song("n2")];
    await player.playPlaylist(other, 0, true);
    // 旧歌单页面的迟到同步不能改写当前的新队列。
    expect(player.syncActivePlaylist([songs[2], songs[0], songs[1]])).toBe(false);
    expect(player.queue.map(song => song.id)).toEqual(["n1", "n2"]);

    // 直接 setQueue（如搜索结果/专辑）不是歌单来源，不能被歌单同步覆盖。
    await player.setQueue([localSong("x"), localSong("y")], 0);
    expect(player.syncActivePlaylist([localSong("y"), localSong("x")])).toBe(false);
    expect(player.queue.map(song => song.id)).toEqual(["x", "y"]);
  });

  it("uses the playlist id to allow large edits while rejecting another playlist containing the current song", async () => {
    const { player } = await import("../src/lib/player");
    const songs = [localSong("a"), song("b"), localSong("c"), song("d")];
    await player.playPlaylist(songs, 1, true, "playlist-p");

    // 另一份歌单也含当前曲 b：ID 不同，绝不能把正在播放的队列换成它的列表。
    expect(player.syncActivePlaylist([songs[1], localSong("x"), localSong("y")], "playlist-q")).toBe(false);
    expect(player.queue.map(song => song.id)).toEqual(["a", "b", "c", "d"]);
    expect(player.index).toBe(1);
    expect(player.song?.id).toBe("b");

    // 同一歌单的大幅删减（4 → 2）属于合法编辑，可以同步。
    expect(player.syncActivePlaylist([songs[1], songs[2]], "playlist-p")).toBe(true);
    expect(player.queue.map(song => song.id)).toEqual(["b", "c"]);
    expect(player.index).toBe(0);
    expect(player.song?.id).toBe("b");
  });

  it("never guesses playlist identity from content", async () => {
    const { player } = await import("../src/lib/player");
    const songs = [localSong("a"), song("b"), localSong("c"), song("d")];
    await player.playPlaylist(songs, 1, true);

    // 只共享当前曲 b 的另一份歌单看起来不像同一歌单的编辑，保持播放队列不变。
    expect(player.syncActivePlaylist([song("x"), songs[1], song("y")])).toBe(false);
    expect(player.syncActivePlaylist([songs[1], song("x")])).toBe(false);
    expect(player.queue.map(song => song.id)).toEqual(["a", "b", "c", "d"]);
    expect(player.index).toBe(1);

    expect(player.syncActivePlaylist([songs[1], songs[0], songs[2], songs[3]])).toBe(false);
    expect(player.syncActivePlaylist([...songs, localSong("e")])).toBe(false);
    expect(player.syncActivePlaylist([...songs.slice(0, 3), localSong("z")], "other")).toBe(false);
    expect(player.queue).toEqual(songs);
    expect(player.index).toBe(1);

    await player.playPlaylist([localSong("a"), localSong("b")], 0, true);
    expect(player.syncActivePlaylist([localSong("a"), localSong("b"), localSong("c")])).toBe(false);
    expect(player.queue.map(song => song.id)).toEqual(["a", "b"]);
    await player.playPlaylist([localSong("a"), localSong("b")], 0, true, "playlist-2");
    expect(player.syncActivePlaylist([localSong("a"), localSong("b"), localSong("c")], "playlist-2")).toBe(true);
    expect(player.queue.map(song => song.id)).toEqual(["a", "b", "c"]);
  });

  it("keeps a partial 'play selected' queue detached from later playlist edits and sort changes", async () => {
    const { player } = await import("../src/lib/player");
    const all = [localSong("a"), song("b"), localSong("c"), song("d")];
    // “播放所选”只选了 4 首中的 2 首：传 null 表示不是完整歌单起播，不记录同步快照。
    const audio = player.audio;
    await player.playPlaylist([all[1], all[3]], 0, true, null);
    expect(player.queue.map(song => song.id)).toEqual(["b", "d"]);
    expect(player.index).toBe(0);
    expect(player.song?.id).toBe("b");

    // 之后 playCounts/排序变化让歌单页回传“完整新顺序”，也不得把子集队列扩成整张歌单。
    expect(player.syncActivePlaylist(all, "playlist-1")).toBe(false);
    expect(player.syncActivePlaylist([all[3], all[1], all[0], all[2]], "playlist-1")).toBe(false);
    expect(player.queue.map(song => song.id)).toEqual(["b", "d"]);
    expect(player.index).toBe(0);
    expect(player.song?.id).toBe("b");
    expect(player.audio).toBe(audio);

    // 同一来源歌单的“播放所选”子集同样不参与同步。
    const local = ["l1", "l2", "l3", "l4"].map(localSong);
    await player.playPlaylist([local[0], local[2]], 0, false, null);
    expect(player.mixedQueue).toBe(false);
    expect(player.queue.map(song => song.id)).toEqual(["l1", "l3"]);
    expect(player.syncActivePlaylist(local, "playlist-local")).toBe(false);
    expect(player.syncActivePlaylist([local[2], local[3], local[0], local[1]], "playlist-local")).toBe(false);
    expect(player.queue.map(song => song.id)).toEqual(["l1", "l3"]);
    expect(player.index).toBe(0);

    // 之后正常从完整歌单起播会重新记录快照，同步恢复工作。
    await player.playPlaylist(all, 1, true, "playlist-1");
    expect(player.syncActivePlaylist([all[3], all[1], all[0], all[2]], "playlist-1")).toBe(true);
    expect(player.queue.map(song => song.id)).toEqual(["d", "b", "a", "c"]);
    expect(player.index).toBe(1);
    expect(player.song?.id).toBe("b");
  });
});

describe("music center queue regressions", () => {
  it("keeps the original mixed queue when appending or inserting from another source", async () => {
    const {player} = await import("../src/lib/player");
    await player.playPlaylist([localSong("A"), localSong("B")], 1, true, "saved");
    await player.setQueue([localSong("L"),localSong("M")],0);
    const online = song("N");
    player.queueTrack(online, "next", true);
    expect(player.activeSource).toBe("temporary");
    expect(player.queue.map(x => x.id)).toEqual(["L","N","M"]);
    expect(player.addToCurrentQueue([online,online,localSong("Z")])).toBe(1);
    expect(player.addToCurrentQueue([online])).toBe(0);
    player.insertOneShot([song("Q","qqmusic")]);
    expect(player.queueFor("mixed").map(x => x.id)).toEqual(["A","B"]);
    expect(player.queueFor("local").map(x => x.id)).toEqual(["L","M"]);
    expect(player.song?.id).toBe("L");
  });

  it("honors explicit next and listening history in shuffle, including queue actions", async () => {
    const {player} = await import("../src/lib/player");
    const list = ["A","B","C","D"].map(localSong);
    await player.setQueue(list,0);
    player.mode = "shuffle";
    const random = vi.spyOn(Math,"random").mockReturnValue(.99);
    try {
      player.queueTrack(list[2], "next", true);
      player.next(); await flush();
      expect(player.song?.id).toBe("C");
      player.prev(); await flush();
      expect(player.song?.id).toBe("A");
      player.moveQueueItem(2,1,"local",true);
      player.next(); await flush();
      expect(player.song?.id).toBe("B");
    } finally { random.mockRestore(); }
  });

  it("keeps silence when removing a paused song from the queue or the library", async () => {
    const {player} = await import("../src/lib/player");
    await player.setQueue(["A","B","C"].map(localSong), 0);
    player.toggle();
    player.removeFromQueue(0); await flush();
    expect(player.song?.id).toBe("B");
    expect(player.playing).toBe(false);
    player.removeLocalTracks(["B"]); await flush();
    expect(player.song?.id).toBe("C");
    expect(player.audio.play).toHaveBeenCalledTimes(1);
    player.toggle(); await flush();
    expect(player.audio.src).toBe("blob:C");
  });

  it("skips missing songs on natural end but respects direct user selection", async () => {
    const {player} = await import("../src/lib/player");
    vi.mocked(invoke).mockResolvedValue("");
    await player.playPlaylist([localSong("A"), song("bad"), localSong("B")], 0, true);
    const audio = player.audio as unknown as AudioStub;
    audio.ended = true;
    audio.dispatchEvent(new Event("ended"));
    await vi.waitFor(() => expect(player.audio.src).toBe("blob:B"));
    expect(player.skipNotice).toContain("bad");
    await player.playAt(1);
    expect(player.song?.id).toBe("bad");
    expect(player.error).toBeTruthy();
  });

  it("interrupts single repeat once and removes the temporary song", async () => {
    const {player} = await import("../src/lib/player");
    await player.setQueue(["A","B"].map(localSong),0);
    player.mode = "one";
    player.insertOneShot([localSong("X")]);
    const audio = player.audio as unknown as AudioStub;
    for (const id of ["X","B"]) {
      audio.ended = true; audio.dispatchEvent(new Event("ended"));
      await vi.waitFor(() => expect(player.audio.src).toBe("blob:" + id));
    }
    expect(player.queue.map(s => s.id)).toEqual(["A","B"]);
    expect(player.mode).toBe("one");
  });

  it("restores opt-in metadata only, paused, and drops temporary stream URLs", async () => {
    const {player,PlayerEngine} = await import("../src/lib/player");
    vi.mocked(invoke).mockResolvedValue("mock");
    await player.playPlaylist([{...song("a"),pic:"https://example.com/private"},localSong("blob")],0,true);
    player.cur=27; player.mode="shuffle"; player.setRemember(true);
    player.dispose();
    const raw = localStorage.getItem("wb_music_resume_v1")!;
    expect(raw).not.toContain("https://");
    expect(raw).not.toContain("blob");
    const restored=PlayerEngine.create();
    try {
      expect(restored.queue.map(x=>x.id)).toEqual(["a"]);
      expect(restored.cur).toBe(27);
      expect(restored.mode).toBe("shuffle");
      expect(restored.audio.play).not.toHaveBeenCalled();
      restored.setRemember(false);
      expect(localStorage.getItem("wb_music_resume_v1")).toBeNull();
    } finally {restored.dispose();}
  });

  it("keeps unsaved preferences visible and permits retry after a storage failure", async () => {
    const {writeMusicPreference, readMusicPreference, retryMusicWrites, hasPendingMusicWrites} = await import("../src/lib/music/storage");
    const fail = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {throw Error("quota");});
    writeMusicPreference("test_pref", "manual");
    expect(hasPendingMusicWrites()).toBe(true);
    expect(readMusicPreference("test_pref")).toBe("manual");
    fail.mockRestore();
    retryMusicWrites();
    expect(localStorage.getItem("test_pref")).toBe("manual");
    expect(hasPendingMusicWrites()).toBe(false);
    localStorage.removeItem("test_pref");
  });

  it("caps consecutive auto-skips at 3 and stops on all-invalid queues without looping", async () => {
    const { player } = await import("../src/lib/player");
    vi.mocked(invoke).mockResolvedValue("");
    await player.playPlaylist([localSong("ok"), song("b1"), song("b2"), song("b3"), song("b4"), localSong("tail")], 0, true);
    const audio = player.audio as unknown as AudioStub;
    audio.ended = true;
    audio.dispatchEvent(new Event("ended"));
    await vi.waitFor(() => expect(player.song?.id).toBe("b4"));
    expect(player.skipNotice).toContain("b1");
    expect(player.skipNotice).toContain("b2");
    expect(player.skipNotice).toContain("b3");
    expect(player.skipNotice).not.toContain("b4");
    expect(player.playing).toBe(false);
  });

  it("keeps shuffle listening history working after metadata updates replace song objects", async () => {
    const { player } = await import("../src/lib/player");
    const a = localSong("a");
    const b = localSong("b");
    const c = localSong("c");
    await player.setQueue([a, b, c], 0);
    player.mode = "shuffle";
    const random = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      player.next(); await flush();
      expect(player.song?.id).toBe("c");
      // 元数据刷新替换了本地队列里的曲目对象实例，prev 仍应按 songKey 回到实际听过的 a。
      player.updateLocalTrackMetadata({
        ref: { source: "local", libraryTrackId: "a" },
        title: "A-更新后",
        artists: ["新歌手"],
        album: "新专辑",
        durationMs: 1000,
        access: "local",
      });
      player.prev(); await flush();
      expect(player.song?.id).toBe("a");
    } finally {
      random.mockRestore();
    }
  });

  it("refuses to contaminate a single-source local queue when an upgraded playlist adds online tracks", async () => {
    const { player } = await import("../src/lib/player");
    const l1 = localSong("l1");
    const l2 = localSong("l2");
    await player.playPlaylist([l1, l2], 0, false, "pl-local");
    expect(player.activeSource).toBe("local");
    const synced = player.syncActivePlaylist([l1, song("online-1", "netease"), l2], "pl-local");
    expect(synced).toBe(false);
    expect(player.queueFor("local").every(item => item.source === "local")).toBe(true);
    expect(player.queueFor("local").map(item => item.id)).toEqual(["l1", "l2"]);
  });
});

it("preserves a reserved entry across metadata refresh and one-shot playback",async()=>{
  const {player}=await import("../src/lib/player");
  await player.setQueue(["A","B","C","D"].map(localSong),0);
  player.mode="shuffle";
  const rng=vi.spyOn(Math,"random").mockReturnValue(.99);
  try {
    player.queueTrack({...localSong("B"),localUrl:undefined},"next",true);
    player.updateLocalTrackMetadata({ref:{source:"local",libraryTrackId:"B"},title:"B new",artists:[],durationMs:50,access:"public"});
    player.insertOneShot([localSong("X")]);
    player.next(); await flush(); expect(player.song?.id).toBe("X");
    player.next(); await flush(); expect(player.song?.name).toBe("B new");
  } finally { rng.mockRestore(); }
});

it("recovers the replaced temporary mix without autoplay or changing the combined queue",async()=>{
  const {player}=await import("../src/lib/player");
  await player.playPlaylist(["A","B"].map(localSong),0,true);
  await player.setQueue(["L","M"].map(localSong),0);
  player.queueTrack(song("N"),"next",true);
  player.addToCurrentQueue([localSong("manual")]);
  await player.setQueue(["X","Y"].map(localSong),0);
  player.queueTrack(song("Q"),"next",true);
  player.restorePreviousMix();
  expect(player.queue.map(s=>s.id)).toEqual(["L","N","M","manual"]);
  expect(player.queueFor("mixed").map(s=>s.id)).toEqual(["A","B"]);
  expect(player.audio.paused).toBe(true);
});

it("rechecks local files on resume and selects the next durable entry paused",async()=>{
  const {player,PlayerEngine}=await import("../src/lib/player");
  vi.mocked(invoke).mockImplementation(async name=>name==="library_list"?{tracks:[],roots:[]}:"mock");
  await player.playPlaylist([song("a"),{...localSong("gone"),localUrl:undefined},song("b")],1,true);
  player.cur=10;player.setRemember(true);player.dispose();
  const resumed=PlayerEngine.create();
  try {
    await flush();
    expect(resumed.song?.id).toBe("b");
    expect(resumed.cur).toBe(0);
    expect(resumed.audio.play).not.toHaveBeenCalled();
  } finally { resumed.setRemember(false);resumed.dispose(); }
});

it("removing a duplicate does not cancel the reserved queue entry",async()=>{
  const {player}=await import("../src/lib/player");
  const duplicate=localSong("B");
  await player.setQueue([localSong("A"),duplicate,duplicate,localSong("D")],0);
  const rng=vi.spyOn(Math,"random").mockReturnValue(.99);
  try {
    player.mode="shuffle";
    player.moveQueueItem(2,1,"local",true);
    player.removeFromQueue(2);
    player.next();await flush();
    expect(player.song?.id).toBe("B");
  }finally{rng.mockRestore()}
});

describe("completion review M03/M07/M18 requested-next entry identity", () => {
  const bareLocal = (id: string, name = id): Song => ({ ...song(id, "local"), name });

  it("keeps the reservation on the exact duplicate entry across metadata refresh and removal", async () => {
    const { player } = await import("../src/lib/player");
    const first = bareLocal("B", "B 第一条");
    const second = bareLocal("B", "B 第二条");
    await player.setQueue([localSong("A"), first, second, localSong("D")], 0);
    player.mode = "shuffle";
    const rng = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      player.moveQueueItem(2, 1, "local", true);
      expect(player.queue.map(s => s.name)).toEqual(["A", "B 第二条", "B 第一条", "D"]);
      player.updateLocalTrackMetadata({ ref: { source: "local", libraryTrackId: "B" }, title: "B 新标签", artists: [], durationMs: 100, access: "public" });
      expect(player.queue.map(s => s.name)).toEqual(["A", "B 新标签", "B 新标签", "D"]);
      // 删除未被预约的那一条重复曲：预约仍指向原来的条目。
      player.removeFromQueue(2);
      expect(player.queue.map(s => s.name)).toEqual(["A", "B 新标签", "D"]);
      player.next(); await flush();
      expect(player.song?.name).toBe("B 新标签");
      expect(player.index).toBe(1);
      // 预约曲播完后回到随机，而不是被另一条重复曲再次当作预约。
      player.next(); await flush();
      expect(player.song?.id).toBe("D");
    } finally { rng.mockRestore(); }
  });

  it("plays every consecutive one-shot before the reserved entry and then resumes shuffle", async () => {
    const { player } = await import("../src/lib/player");
    await player.setQueue(["A", "B", "C", "D"].map(localSong), 0);
    player.mode = "shuffle";
    const rng = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      player.queueTrack(localSong("C"), "next", true);
      player.insertOneShot([localSong("X")]);
      player.insertOneShot([localSong("Y")]);
      expect(player.queue.map(s => s.id)).toEqual(["A", "X", "Y", "C", "B", "D"]);
      const seen: string[] = [];
      for (let i = 0; i < 4; i++) { player.next(); await flush(); seen.push(player.song?.id ?? ""); }
      expect(seen).toEqual(["X", "Y", "C", "D"]);
      expect(player.queue.map(s => s.id)).toEqual(["A", "C", "B", "D"]);
    } finally { rng.mockRestore(); }
  });

  it("inserts one-shots as the next items even when the current song is the last queue entry", async () => {
    const { player } = await import("../src/lib/player");
    await player.setQueue(["A", "B", "C"].map(localSong), 2);
    player.insertOneShot([localSong("X")]);
    expect(player.queue.map(s => s.id)).toEqual(["X", "A", "B", "C"]);
    expect(player.index).toBe(3);
    player.insertOneShot([localSong("Y")]);
    expect(player.queue.map(s => s.id)).toEqual(["X", "Y", "A", "B", "C"]);
    expect(player.index).toBe(4);
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) { player.next(); await flush(); seen.push(player.song?.id ?? ""); }
    expect(seen).toEqual(["X", "Y", "A", "B"]);
    expect(player.queue.map(s => s.id)).toEqual(["A", "B", "C"]);
  });

  it("plays an inserted one-shot before a reservation that is already at the queue end", async () => {
    const { player } = await import("../src/lib/player");
    await player.setQueue(["A", "B", "C"].map(localSong), 2);
    player.mode = "shuffle";
    const rng = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      player.queueTrack(localSong("D"), "next", true);
      expect(player.queue.map(s => s.id)).toEqual(["A", "B", "C", "D"]);
      player.insertOneShot([localSong("X")]);
      expect(player.queue.map(s => s.id)).toEqual(["A", "B", "C", "X", "D"]);
      player.next(); await flush();
      expect(player.song?.id).toBe("X");
      player.next(); await flush();
      expect(player.song?.id).toBe("D");
      expect(player.index).toBe(3);
      // 预约兑现后继续随机：0.99 从末尾索引 3 落到索引 2。
      player.next(); await flush();
      expect(player.song?.id).toBe("C");
    } finally { rng.mockRestore(); }
  });

  it("clears the reservation and resumes shuffle when the reserved queue entry is removed", async () => {
    const { player } = await import("../src/lib/player");
    await player.setQueue(["A", "B", "C", "D"].map(localSong), 0);
    player.mode = "shuffle";
    const rng = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      player.queueTrack(localSong("C"), "next", true);
      expect(player.queue.map(s => s.id)).toEqual(["A", "C", "B", "D"]);
      player.removeFromQueue(1);
      expect(player.queue.map(s => s.id)).toEqual(["A", "B", "D"]);
      player.next(); await flush();
      expect(player.song?.id).toBe("D"); // 0.99：随机跳过当前项落到末尾
    } finally { rng.mockRestore(); }
  });

  it("keeps the reservation when unrelated local tracks disappear but clears it with the reserved track", async () => {
    const { player } = await import("../src/lib/player");
    await player.setQueue(["A", "B", "C", "D"].map(localSong), 0);
    player.mode = "shuffle";
    const rng = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      player.queueTrack(localSong("C"), "next", true);
      player.removeLocalTracks(["B"]);
      expect(player.queue.map(s => s.id)).toEqual(["A", "C", "D"]);
      player.next(); await flush();
      expect(player.song?.id).toBe("C");
      player.next(); await flush();
      expect(player.song?.id).toBe("D");
    } finally { rng.mockRestore(); }
    // 再预约一次 C，随后从曲库移除 C 本身：预约失效并恢复随机。
    await player.setQueue(["A", "B", "C", "D"].map(localSong), 0);
    player.mode = "shuffle";
    const rng2 = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      player.queueTrack(localSong("C"), "next", true);
      player.removeLocalTracks(["C"]);
      expect(player.queue.map(s => s.id)).toEqual(["A", "B", "D"]);
      player.next(); await flush();
      expect(player.song?.id).toBe("D");
    } finally { rng2.mockRestore(); }
  });

  it("keeps the reservation when playlist sync reorders it and clears it when the song leaves the playlist", async () => {
    const { player } = await import("../src/lib/player");
    const songs = ["A", "B", "C", "D"].map(localSong);
    await player.playPlaylist(songs, 0, true, "pl-sync");
    player.mode = "shuffle";
    const rng = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      // B 原本就在下一首：queueTrack 会替换成独立副本，但歌单顺序仍是快照原样。
      player.queueTrack(songs[1], "next", true);
      expect(player.queue.map(s => s.id)).toEqual(["A", "B", "C", "D"]);
      expect(player.syncActivePlaylist([songs[0], songs[2], songs[1], songs[3]], "pl-sync")).toBe(true);
      expect(player.queue.map(s => s.id)).toEqual(["A", "C", "B", "D"]);
      expect(player.index).toBe(0);
      player.next(); await flush();
      expect(player.song?.id).toBe("B");
      expect(player.index).toBe(2);
      // 预约曲播完后恢复随机（0.99 落到末尾 D）。
      player.next(); await flush();
      expect(player.song?.id).toBe("D");

      // 歌单编辑把预约曲 B 删除：预约随之取消，仍播放当前曲并恢复随机。
      await player.playPlaylist(songs, 0, true, "pl-sync-2");
      player.queueTrack(songs[1], "next", true);
      expect(player.syncActivePlaylist([songs[0], songs[2], songs[3]], "pl-sync-2")).toBe(true);
      expect(player.queue.map(s => s.id)).toEqual(["A", "C", "D"]);
      player.next(); await flush();
      expect(player.song?.id).toBe("D");
    } finally { rng.mockRestore(); }
  });

  it("honors the reserved entry after a playlist reorder in list-loop and single-repeat modes", async () => {
    const { player } = await import("../src/lib/player");
    const songs = ["A", "B", "C", "D"].map(localSong);
    await player.playPlaylist(songs, 0, true, "pl-all");
    player.queueTrack(songs[1], "next", true);
    expect(player.syncActivePlaylist([songs[0], songs[2], songs[1], songs[3]], "pl-all")).toBe(true);
    expect(player.queue.map(s => s.id)).toEqual(["A", "C", "B", "D"]);
    player.next(); await flush();
    expect(player.song?.id).toBe("B");
    expect(player.index).toBe(2);
    player.next(); await flush();
    expect(player.song?.id).toBe("D");

    const repeat = ["A", "B", "C", "D"].map(localSong);
    await player.playPlaylist(repeat, 0, true, "pl-one");
    player.mode = "one";
    player.queueTrack(repeat[1], "next", true);
    expect(player.syncActivePlaylist([repeat[0], repeat[2], repeat[1], repeat[3]], "pl-one")).toBe(true);
    expect(player.queue.map(s => s.id)).toEqual(["A", "C", "B", "D"]);
    const audio = player.audio as unknown as AudioStub;
    audio.ended = true; audio.dispatchEvent(new Event("ended"));
    await vi.waitFor(() => expect(player.song?.id).toBe("B"));
    expect(player.index).toBe(2);
    expect(player.mode).toBe("one");
  });

  it("reserves one duplicate for next and lets the latest request replace the previous one", async () => {
    const { player } = await import("../src/lib/player");
    const b1 = localSong("B");
    const b2 = { ...localSong("B"), name: "B 第二条" };
    await player.setQueue([localSong("A"), b1, b2, localSong("D")], 0);
    player.mode = "shuffle";
    const rng = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      player.queueTrack({ ...localSong("B"), name: "B 新请求" }, "next", true);
      expect(player.queue.map(s => s.id)).toEqual(["A", "B", "B", "D"]);
      expect(player.queue[1].name).toBe("B 新请求");
      player.next(); await flush();
      expect(player.song).toBe(player.queue[1]);
      expect(player.index).toBe(1);
      // 播完这一条后恢复随机：0.99 从索引 1 落到末尾，不会把另一条 B 当成预约。
      player.next(); await flush();
      expect(player.song?.id).toBe("D");

      await player.setQueue(["A", "B", "C", "D"].map(localSong), 0);
      player.queueTrack(localSong("B"), "next", true);
      player.queueTrack(localSong("C"), "next", true);
      expect(player.queue.map(s => s.id)).toEqual(["A", "C", "B", "D"]);
      player.next(); await flush();
      expect(player.song?.id).toBe("C");
      player.next(); await flush();
      expect(player.song?.id).toBe("D");
    } finally { rng.mockRestore(); }
  });

  it("keeps the reservation when adding a foreign-source track moves the active queue into the combined queue", async () => {
    const { player } = await import("../src/lib/player");
    await player.setQueue(["A", "B", "C"].map(localSong), 0);
    player.mode = "shuffle";
    const rng = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      player.queueTrack(localSong("B"), "next", true);
      expect(player.activeSource).toBe("local");
      expect(player.addToCurrentQueue([song("N")])).toBe(1);
      expect(player.activeSource).toBe("mixed");
      expect(player.queue.map(s => s.id)).toEqual(["A", "B", "C", "N"]);
      player.next(); await flush();
      expect(player.song?.id).toBe("B");
      expect(player.index).toBe(1);
    } finally { rng.mockRestore(); }
  });

  it("keeps the reservation when the reserved entry is moved to the queue end", async () => {
    const { player } = await import("../src/lib/player");
    await player.setQueue(["A", "B", "C", "D"].map(localSong), 0);
    player.mode = "shuffle";
    const rng = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      player.queueTrack(localSong("C"), "next", true);
      expect(player.queue.map(s => s.id)).toEqual(["A", "C", "B", "D"]);
      player.queueTrack(localSong("C"), "end", true);
      expect(player.queue.map(s => s.id)).toEqual(["A", "B", "D", "C"]);
      player.next(); await flush();
      expect(player.song?.id).toBe("C");
      expect(player.index).toBe(3);
    } finally { rng.mockRestore(); }
  });

  it("honors a reserved entry in single repeat and repeats the reserved song instead of advancing", async () => {
    const { player } = await import("../src/lib/player");
    await player.setQueue(["A", "B", "C", "D"].map(localSong), 0);
    player.mode = "one";
    player.queueTrack(localSong("B"), "next", true);
    const audio = player.audio as unknown as AudioStub;
    audio.ended = true; audio.dispatchEvent(new Event("ended"));
    await vi.waitFor(() => expect(player.audio.src).toBe("blob:B"));
    expect(player.song?.id).toBe("B");
    expect(player.index).toBe(1);
    // 单曲循环：预约曲结束后重复 B，而不是前进到 C。
    audio.ended = true; audio.dispatchEvent(new Event("ended"));
    await vi.waitFor(() => expect(player.audio.play).toHaveBeenCalledTimes(3));
    await flush();
    expect(player.song?.id).toBe("B");
    expect(player.index).toBe(1);
  });

  it("remaps local ids across the current entry, reservation, history and playlist snapshot", async () => {
    const { player } = await import("../src/lib/player");
    const songs = ["A", "B", "C", "D"].map(localSong);
    await player.playPlaylist(songs, 0, false, "pl-remap");
    player.mode = "shuffle";
    const rng = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      player.queueTrack(songs[1], "next", true);
      const remap = { A: "A2", B: "B2", C: "C2", D: "D2" };
      player.remapLocalTracks(remap);
      expect(player.queue.map(s => s.id)).toEqual(["A2", "B2", "C2", "D2"]);
      expect(player.song?.id).toBe("A2");
      expect(player.index).toBe(0);
      expect(player.audio.src).toBe("blob:A");
      // 重新映射后歌单快照仍可识别并同步，预约 B2 仍有效。
      const synced = [songs[0], songs[2], songs[1], songs[3]].map(s => ({ ...s, id: remap[s.id as keyof typeof remap] }));
      expect(player.syncActivePlaylist(synced, "pl-remap")).toBe(true);
      expect(player.queue.map(s => s.id)).toEqual(["A2", "C2", "B2", "D2"]);
      player.next(); await flush();
      expect(player.song?.id).toBe("B2");
    } finally { rng.mockRestore(); }
  });
});

describe("completion review M08/M15 resume verification", () => {
  const resumeSong = (id: string, source = "local"): Song => ({ source, id, name: id, artist: "歌手", album: "", pic: "", durationMs: 180000 });
  const libraryTracks = (ids: string[], missing: string[] = []) => ids.map(id => ({
    id, canonical_path: `D:\\Music\\${id}.flac`, title: id, artists: ["歌手"], album: null,
    duration_ms: 180000, availability: missing.includes(id) ? "missing" : "available",
    lyric_path: null, added_at: 1,
  }));
  const snapshot = (ids: string[], index: number, position = 0, mode: "all" | "one" | "shuffle" = "all") => ({
    queues: { temporary: [], netease: [], kugou: [], qqmusic: [], local: ids.map(id => resumeSong(id)), mixed: [] },
    indexes: { temporary: -1, netease: -1, kugou: -1, qqmusic: -1, local: index, mixed: -1 },
    source: "local", mode, position,
  });

  it("revalidates the saved local queue, shifts the index and keeps the saved position paused", async () => {
    const { player, PlayerEngine } = await import("../src/lib/player");
    vi.mocked(invoke).mockImplementation(async (name, args) => {
      if (name === "library_list") return { roots: [], tracks: libraryTracks(["b", "c"], ["a"]) };
      if (name === "library_resolve_playback") {
        const id = String((args as { trackId?: string }).trackId ?? "");
        return { url: "blob:" + id, track: libraryTracks([id])[0] };
      }
      if (name === "library_lyric") return { status: "none", lrc: "" };
      if (name === "music_search") return [];
      return "";
    });
    localStorage.setItem("wb_music_resume_v1", JSON.stringify(snapshot(["a", "b", "c"], 1, 12, "shuffle")));
    player.dispose();
    const resumed = PlayerEngine.create();
    try {
      await vi.waitFor(() => expect(resumed.queue.map(s => s.id)).toEqual(["b", "c"]));
      expect(resumed.song?.id).toBe("b");
      expect(resumed.index).toBe(0);
      expect(resumed.cur).toBe(12);
      expect(resumed.audio.play).not.toHaveBeenCalled();
      expect(resumed.audio.src).toBe("");
      const listCall = vi.mocked(invoke).mock.calls.find(([name]) => name === "library_list");
      expect((listCall?.[1] as { verifyIds?: string[] }).verifyIds?.slice().sort()).toEqual(["a", "b", "c"]);
      // 用户主动开始播放后仍从保存的 12 秒处继续。
      (resumed.audio as unknown as AudioStub).duration = 180;
      resumed.toggle();
      await vi.waitFor(() => expect(resumed.audio.currentTime).toBe(12));
      expect(resumed.audio.play).toHaveBeenCalled();
    } finally { resumed.setRemember(false); resumed.dispose(); }
  });

  it("selects the next playable entry paused and clears the position when the resumed current track is missing", async () => {
    const { player, PlayerEngine } = await import("../src/lib/player");
    vi.mocked(invoke).mockImplementation(async name => name === "library_list"
      ? { roots: [], tracks: libraryTracks(["a", "c"], ["b"]) } : "");
    localStorage.setItem("wb_music_resume_v1", JSON.stringify(snapshot(["a", "b", "c"], 1, 33)));
    player.dispose();
    const resumed = PlayerEngine.create();
    try {
      await vi.waitFor(() => expect(resumed.queue.map(s => s.id)).toEqual(["a", "c"]));
      expect(resumed.song?.id).toBe("c");
      expect(resumed.index).toBe(1);
      expect(resumed.cur).toBe(0);
      expect(resumed.audio.play).not.toHaveBeenCalled();
      expect(resumed.skipNotice).toContain("1 首");
    } finally { resumed.setRemember(false); resumed.dispose(); }
  });

  it("falls back to the previous playable entry when the last resumed track is missing", async () => {
    const { player, PlayerEngine } = await import("../src/lib/player");
    vi.mocked(invoke).mockImplementation(async name => name === "library_list"
      ? { roots: [], tracks: libraryTracks(["a", "b"], ["c"]) } : "");
    localStorage.setItem("wb_music_resume_v1", JSON.stringify(snapshot(["a", "b", "c"], 2, 50)));
    player.dispose();
    const resumed = PlayerEngine.create();
    try {
      await vi.waitFor(() => expect(resumed.queue.map(s => s.id)).toEqual(["a", "b"]));
      expect(resumed.song?.id).toBe("b");
      expect(resumed.index).toBe(1);
      expect(resumed.cur).toBe(0);
      expect(resumed.audio.play).not.toHaveBeenCalled();
    } finally { resumed.setRemember(false); resumed.dispose(); }
  });

  it("clears the queue silently when every resumed local track is missing", async () => {
    const { player, PlayerEngine } = await import("../src/lib/player");
    vi.mocked(invoke).mockImplementation(async name => name === "library_list"
      ? { roots: [], tracks: libraryTracks(["a", "b"], ["a", "b"]) } : "");
    localStorage.setItem("wb_music_resume_v1", JSON.stringify(snapshot(["a", "b"], 0, 20)));
    player.dispose();
    const resumed = PlayerEngine.create();
    try {
      await vi.waitFor(() => expect(resumed.queue).toEqual([]));
      expect(resumed.song).toBeNull();
      expect(resumed.index).toBe(-1);
      expect(resumed.cur).toBe(0);
      expect(resumed.audio.play).not.toHaveBeenCalled();
      expect(resumed.skipNotice).toContain("2 首");
    } finally { resumed.setRemember(false); resumed.dispose(); }
  });

  it("keeps the queue paused with a notice when resume verification cannot reach the library", async () => {
    const { player, PlayerEngine } = await import("../src/lib/player");
    vi.mocked(invoke).mockImplementation(async name => {
      if (name === "library_list") throw new Error("曲库接口不可用");
      return "";
    });
    localStorage.setItem("wb_music_resume_v1", JSON.stringify(snapshot(["a", "b"], 1, 45)));
    player.dispose();
    const resumed = PlayerEngine.create();
    try {
      await vi.waitFor(() => expect(resumed.skipNotice).toContain("无法核验"));
      expect(resumed.queue.map(s => s.id)).toEqual(["a", "b"]);
      expect(resumed.song?.id).toBe("b");
      expect(resumed.cur).toBe(45);
      expect(resumed.audio.play).not.toHaveBeenCalled();
    } finally { resumed.setRemember(false); resumed.dispose(); }
  });

  it("drops a one-shot from the saved session and resumes the next durable entry paused", async () => {
    const { player, PlayerEngine } = await import("../src/lib/player");
    const durable = (id: string): Song => ({ ...song(id, "local") });
    vi.mocked(invoke).mockImplementation(async name => name === "library_list"
      ? { roots: [], tracks: libraryTracks(["A", "B", "C", "D"]) } : "mock");
    await player.setQueue(["A", "B", "C", "D"].map(durable), 0);
    player.insertOneShot([localSong("X")]);
    player.next(); await flush();
    expect(player.song?.id).toBe("X");
    player.cur = 7;
    player.setRemember(true);
    player.dispose();
    const raw = localStorage.getItem("wb_music_resume_v1")!;
    const saved = JSON.parse(raw);
    expect(saved.queues.local.map((s: Song) => s.id)).toEqual(["A", "B", "C", "D"]);
    expect(saved.indexes.local).toBe(1);
    expect(saved.position).toBe(0);
    expect(raw).not.toContain("blob:");
    expect(raw).not.toContain('"X"');
    const resumed = PlayerEngine.create();
    try {
      await vi.waitFor(() => expect(resumed.queue.map(s => s.id)).toEqual(["A", "B", "C", "D"]));
      expect(resumed.song?.id).toBe("B");
      expect(resumed.index).toBe(1);
      expect(resumed.cur).toBe(0);
      expect(resumed.audio.play).not.toHaveBeenCalled();
    } finally { resumed.setRemember(false); resumed.dispose(); }
  });

  it("still removes the remaining missing tracks when the user edits the queue during resume verification", async () => {
    const pending = deferred<{ roots: never[]; tracks: ReturnType<typeof libraryTracks> }>();
    const { player, PlayerEngine } = await import("../src/lib/player");
    vi.mocked(invoke).mockImplementation(async name => name === "library_list" ? pending.promise : "");
    localStorage.setItem("wb_music_resume_v1", JSON.stringify(snapshot(["a", "b", "c", "d"], 0, 15)));
    player.dispose();
    const resumed = PlayerEngine.create();
    try {
      expect(resumed.song?.id).toBe("a");
      // 用户在核验返回前移除了 b；核验返回后仍应清理其余失效项 c，且不回滚用户的删除。
      resumed.removeFromQueue(1);
      expect(resumed.queue.map(s => s.id)).toEqual(["a", "c", "d"]);
      pending.resolve({ roots: [], tracks: libraryTracks(["a", "d"], ["c"]) });
      await vi.waitFor(() => expect(resumed.queue.map(s => s.id)).toEqual(["a", "d"]));
      expect(resumed.song?.id).toBe("a");
      expect(resumed.index).toBe(0);
      expect(resumed.cur).toBe(15);
      expect(resumed.audio.play).not.toHaveBeenCalled();
      expect(resumed.skipNotice).toContain("1 首");
    } finally { resumed.setRemember(false); resumed.dispose(); }
  });
});

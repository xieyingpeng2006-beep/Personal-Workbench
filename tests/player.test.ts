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

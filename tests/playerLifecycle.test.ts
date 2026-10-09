import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { Song } from "../src/lib/player";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
class AudioStub extends EventTarget {
  static instances: AudioStub[] = [];
  src = ""; currentSrc = ""; currentTime = 0; duration = 100;
  paused = true; ended = false; volume = 1; error: { code: number } | null = null;
  listeners = new Map<string, Set<EventListener>>();
  constructor() { super(); AudioStub.instances.push(this); }
  override addEventListener(type: string, callback: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
    super.addEventListener(type, callback, options);
    if (typeof callback === "function") {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)!.add(callback);
    }
  }
  override removeEventListener(type: string, callback: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) {
    super.removeEventListener(type, callback, options);
    if (typeof callback === "function") this.listeners.get(type)?.delete(callback);
  }
  play = vi.fn(async () => { this.paused = false; this.ended = false; this.currentSrc = this.src; this.dispatchEvent(new Event("play")); });
  pause = vi.fn(() => { this.paused = true; this.dispatchEvent(new Event("pause")); });
  removeAttribute = vi.fn((name: string) => { if (name === "src") this.src = ""; });
  load = vi.fn(() => { this.currentTime = 0; this.currentSrc = ""; this.ended = false; this.error = null; });
  finish() {
    this.currentTime = this.duration; this.ended = true; this.paused = true;
    this.dispatchEvent(new Event("pause")); this.dispatchEvent(new Event("ended"));
  }
  get listenerCount() { return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0); }
}
const song = (id: string): Song => ({ source: "netease", id, name: id, artist: "作者", album: "", pic: "", durationMs: 100000 });
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}
beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks(); AudioStub.instances = []; vi.stubGlobal("Audio", AudioStub);
  vi.mocked(invoke).mockImplementation((name, args) => Promise.resolve(name === "music_play_url" ? `https://audio/${args?.id}` : ""));
});
afterEach(async () => { (await import("../src/lib/player")).player.dispose(); vi.unstubAllGlobals(); });

it("stops/releases the old source and removes handlers before waiting for the next URL", async () => {
  const { player } = await import("../src/lib/player");
  await player.setQueue([song("a"), song("b")], 0);
  const audio = player.audio as unknown as AudioStub, url = deferred<string>();
  const oldHandlers = [...audio.listeners.get("ended")!];
  vi.mocked(invoke).mockImplementation(name => name === "music_play_url" ? url.promise : Promise.resolve(""));
  const task = player.playAt(1);
  expect(audio.paused).toBe(true); expect(audio.src).toBe(""); expect(player.playing).toBe(false);
  expect(audio.removeAttribute).toHaveBeenLastCalledWith("src"); expect(audio.load).toHaveBeenCalled();
  expect(audio.listenerCount).toBe(0);
  url.resolve("https://audio/b"); await task;
  expect(player.audio).toBe(audio); expect(AudioStub.instances).toHaveLength(1);
  expect(audio.src).toBe("https://audio/b"); expect(audio.listenerCount).toBe(6);
  audio.ended = true;
  oldHandlers.forEach(handler => handler.call(audio, new Event("ended"))); await flush();
  expect(player.index).toBe(1); expect(audio.src).toBe("https://audio/b");
});

it("ignores all old-generation callbacks even if delivered after unbinding", async () => {
  const { player } = await import("../src/lib/player"); await player.setQueue([song("a"), song("b")], 0);
  const audio = player.audio as unknown as AudioStub;
  const old = [...audio.listeners.values()].flatMap(set => [...set]);
  await player.playAt(1);
  audio.currentTime = 70; audio.error = { code: 2 }; audio.ended = true;
  old.forEach(handler => handler.call(audio, new Event("obsolete")));
  expect(player.cur).toBe(0); expect(player.error).toBe(""); expect(player.index).toBe(1);
  expect(player.playing).toBe(true);
});

it("explicit pause revokes auto-next even when ended is delivered with ended=true", async () => {
  const { player } = await import("../src/lib/player"); await player.setQueue([song("a"), song("b")], 0);
  const audio = player.audio as unknown as AudioStub;
  player.toggle(); expect(audio.paused).toBe(true); expect(player.playing).toBe(false);
  audio.finish(); await flush();
  expect(player.index).toBe(0); expect(audio.play).toHaveBeenCalledOnce(); expect(audio.paused).toBe(true);
});

it("normal natural completion advances exactly once despite paused=true", async () => {
  const { player } = await import("../src/lib/player"); await player.setQueue([song("a"), song("b")], 0);
  const audio = player.audio as unknown as AudioStub, handler = [...audio.listeners.get("ended")!][0];
  audio.finish(); handler.call(audio, new Event("ended")); await flush();
  expect(player.index).toBe(1); expect(audio.src).toBe("https://audio/b"); expect(audio.play).toHaveBeenCalledTimes(2);
  expect(player.playing).toBe(true);
});

it("handles natural completion while the initial play Promise is still settling", async () => {
  const { player } = await import("../src/lib/player"), audio = player.audio as unknown as AudioStub, start = deferred<void>();
  audio.play.mockImplementationOnce(async () => {
    audio.paused = false; audio.currentSrc = audio.src; audio.dispatchEvent(new Event("play"));
    await start.promise;
  });
  const task = player.setQueue([song("short"), song("b")], 0); await flush();
  audio.finish(); expect(player.index).toBe(0);
  start.resolve(); await task; await flush();
  expect(player.index).toBe(1); expect(audio.src).toBe("https://audio/b");
});

it("an ended event without true media completion never advances", async () => {
  const { player } = await import("../src/lib/player"); await player.setQueue([song("a"), song("b")], 0);
  player.audio.dispatchEvent(new Event("ended")); await flush();
  expect(player.index).toBe(0);
});

it("an external pause cancels auto-next and UI tracks the underlying paused state", async () => {
  const { player } = await import("../src/lib/player"); await player.setQueue([song("a"), song("b")], 0);
  const audio = player.audio as unknown as AudioStub;
  audio.pause(); expect(player.playing).toBe(false);
  audio.finish(); await flush(); expect(player.index).toBe(0);
  player.toggle(); await flush(); expect(player.playing).toBe(!audio.paused);
});

it("synchronizes play/pause even when the browser events arrive later", async () => {
  const { player } = await import("../src/lib/player"), audio = player.audio as unknown as AudioStub;
  audio.play.mockImplementation(async () => { audio.paused = false; });
  audio.pause.mockImplementation(() => { audio.paused = true; });
  await player.setQueue([song("a")], 0); expect(player.playing).toBe(true);
  player.toggle(); expect(player.playing).toBe(false);
  audio.dispatchEvent(new Event("play")); expect(audio.paused).toBe(true); expect(player.playing).toBe(false);
  player.toggle(); await flush(); expect(player.playing).toBe(true);
});

it("repeated switching has only one listener per event and one active Audio", async () => {
  const { player } = await import("../src/lib/player"), audio = player.audio as unknown as AudioStub;
  await player.setQueue([song("a"), song("b")], 0);
  for (let i = 0; i < 8; i++) await player.playAt(i % 2, true);
  expect(AudioStub.instances).toHaveLength(1);
  expect(audio.listenerCount).toBe(6);
  for (const listeners of audio.listeners.values()) expect(listeners.size).toBe(1);
});

it("dispose is idempotent, removes listeners/account subscription and blocks old commands", async () => {
  const { musicService } = await import("../src/lib/music/service");
  const remove = vi.fn(), account = vi.spyOn(musicService, "onAccountChanged").mockReturnValue(remove);
  const { player } = await import("../src/lib/player"), audio = player.audio as unknown as AudioStub;
  await player.setQueue([song("a"), song("b")], 0);
  player.dispose(); player.dispose();
  expect(account).toHaveBeenCalledOnce(); expect(remove).toHaveBeenCalledOnce();
  expect(audio.listenerCount).toBe(0); expect(audio.src).toBe(""); expect(audio.paused).toBe(true); expect(player.playing).toBe(false);
  const calls = audio.play.mock.calls.length;
  audio.finish(); player.toggle(); player.next(); await player.playSong(song("c"));
  expect(audio.play.mock.calls.length).toBe(calls);
});

it("late URL resolution cannot resurrect a disposed player", async () => {
  const url = deferred<string>(); vi.mocked(invoke).mockImplementation(name => name === "music_play_url" ? url.promise : Promise.resolve());
  const { player } = await import("../src/lib/player"), audio = player.audio as unknown as AudioStub;
  const task = player.setQueue([song("a")], 0); player.dispose(); url.resolve("late"); await task;
  expect(audio.src).toBe(""); expect(audio.play).not.toHaveBeenCalled();
});

it("late play success after disposal is stopped and cannot change UI", async () => {
  const { player } = await import("../src/lib/player"), audio = player.audio as unknown as AudioStub, start = deferred<void>();
  audio.play.mockImplementation(async () => { await start.promise; audio.paused = false; });
  const task = player.setQueue([song("a")], 0); await flush(); player.dispose(); start.resolve(); await task;
  expect(audio.paused).toBe(true); expect(player.playing).toBe(false); expect(audio.src).toBe("");
});

it("module re-evaluation (HMR replacement) disposes old audio before constructing the new owner", async () => {
  const oldModule = await import("../src/lib/player"); await oldModule.player.setQueue([song("a"), song("b")], 0);
  const oldAudio = oldModule.player.audio as unknown as AudioStub;
  vi.resetModules();
  const nextModule = await import("../src/lib/player"); await nextModule.player.setQueue([song("c")], 0);
  const audio = nextModule.player.audio as unknown as AudioStub;
  expect(oldAudio.paused).toBe(true); expect(oldAudio.src).toBe(""); expect(oldAudio.listenerCount).toBe(0);
  expect(audio.paused).toBe(false); expect(AudioStub.instances.filter(instance => !instance.paused)).toHaveLength(1);
  oldAudio.finish(); oldModule.player.next(); await flush();
  expect(audio.src).toBe("https://audio/c"); expect(oldAudio.paused).toBe(true);
  const { releasePlayerOwner } = await import("../src/lib/playerOwner");
  releasePlayerOwner(oldModule.player);
  expect(audio.paused).toBe(false);
  releasePlayerOwner(nextModule.player); expect(audio.paused).toBe(true); expect(audio.src).toBe("");
});

it("HMR preserves each source queue and index while releasing the old Audio and requiring explicit play", async () => {
  const old = (await import("../src/lib/player")).player;
  await old.setQueue([song("a"), song("b")], 1);
  old.addToQueue({ ...song("local"), source: "local", localUrl: "blob:local" });
  old.addToQueue({ ...song("kugou"), source: "kugou" });
  old.toggle();
  const audio = old.audio as unknown as AudioStub;
  // Exercise the real dispose-then-import handoff, including late old disposal.
  old.prepareReplacement();
  const { releasePlayerOwner } = await import("../src/lib/playerOwner");
  releasePlayerOwner(old);
  vi.resetModules();
  const fresh = (await import("../src/lib/player")).player;
  expect(fresh.queueFor("netease").map(s => s.id)).toEqual(["a", "b"]);
  expect(fresh.queueFor("local").map(s => s.id)).toEqual(["local"]);
  expect(fresh.queueFor("kugou").map(s => s.id)).toEqual(["kugou"]);
  expect(fresh.index).toBe(1); expect(fresh.queueSource).toBe("netease");
  expect(fresh.audio.paused).toBe(true); expect(fresh.audio.src).toBe("");
  expect((fresh.audio as unknown as AudioStub).play).not.toHaveBeenCalled();
  expect(audio.src).toBe(""); expect(audio.listenerCount).toBe(0);
  old.prepareReplacement(); releasePlayerOwner(old); audio.finish(); await flush();
  expect(fresh.queueFor("netease")).toHaveLength(2); expect(fresh.audio.paused).toBe(true);
  fresh.toggle(); await flush();
  expect(fresh.audio.src).toBe("https://audio/b"); expect(fresh.playing).toBe(true);
  expect(AudioStub.instances.filter(a => !a.paused)).toHaveLength(1);
});

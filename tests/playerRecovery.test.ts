import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { Song } from "../src/lib/music/types";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

class AudioStub extends EventTarget {
  src = ""; currentSrc = ""; volume = 1; currentTime = 0; duration = 180;
  readyState = 4; paused = true; ended = false; error: { code: number } | null = null;
  autoMetadata = true;
  play = vi.fn(async () => { this.paused = false; });
  pause() { this.paused = true; this.dispatchEvent(new Event("pause")); }
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() {
    this.currentTime = 0; this.readyState = 0; this.error = null;
    if (this.src && this.autoMetadata) { this.readyState = 4; this.dispatchEvent(new Event("loadedmetadata")); }
  }
  fail(code = 2) { this.error = { code }; this.dispatchEvent(new Event("error")); }
}
const song = (id = "a", source = "netease"): Song => ({ id, source, name: id, artist: "fixture", album: "", pic: "", durationMs: 180000 });
const tick = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const urlCalls = () => vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_play_url");
beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks(); vi.useFakeTimers(); vi.stubGlobal("Audio", AudioStub);
  vi.mocked(invoke).mockImplementation((name, args) => Promise.resolve(name === "music_play_url"
    ? `http://127.0.0.1:32100/media/${args?.mediaSessionId}` : ""));
});
afterEach(async () => { (await import("../src/lib/player")).player.dispose(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("replaces an expired lease on the same Audio and resumes at the failed seek without reloading lyrics", async () => {
  const { player } = await import("../src/lib/player"); await player.setQueue([song()], 0);
  const audio = player.audio as unknown as AudioStub, previous = audio.src;
  const lyricCalls = vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_lyric").length;
  player.lyrics = "fixture lyrics"; player.seek(69.271); audio.fail(); await tick();
  expect(audio.src).not.toBe(previous); expect(player.audio).toBe(audio); expect(urlCalls()).toHaveLength(2);
  expect(audio.currentTime).toBe(69.271); expect(audio.paused).toBe(false); expect(player.loading).toBe(false);
  expect(player.lyrics).toBe("fixture lyrics"); expect(player.error).toBe("");
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_lyric")).toHaveLength(lyricCalls);
  expect(invoke).toHaveBeenCalledWith("music_release_session", expect.any(Object));
});

it("coalesces repeated failures and honors pause plus a new seek while resolving", async () => {
  const { player } = await import("../src/lib/player"); await player.setQueue([song()], 0);
  let finish!: (value: string) => void;
  vi.mocked(invoke).mockImplementation(name => name === "music_play_url" ? new Promise(resolve => { finish = resolve as typeof finish; }) : Promise.resolve(""));
  const audio = player.audio as unknown as AudioStub;
  player.seek(60); audio.fail(); audio.fail(); audio.dispatchEvent(new Event("stalled"));
  player.toggle(); player.seek(91); expect(player.cur).toBe(91);
  finish("http://127.0.0.1:32100/media/fresh"); await tick();
  expect(audio.currentTime).toBe(91); expect(audio.paused).toBe(true); expect(player.playing).toBe(false);
  expect(urlCalls()).toHaveLength(2); expect(player.loading).toBe(false);
});

it("waits for metadata before restoring position and respects a pause during play settlement", async () => {
  const { player } = await import("../src/lib/player"); await player.setQueue([song()], 0);
  const audio = player.audio as unknown as AudioStub; audio.autoMetadata = false;
  player.seek(42); audio.fail(); await tick();
  expect(audio.currentTime).toBe(0); expect(player.cur).toBe(42); expect(audio.play).toHaveBeenCalledTimes(1);
  let finish!: () => void; audio.play.mockImplementationOnce(() => new Promise(resolve => { audio.paused = false; finish = resolve; }));
  audio.readyState = 1; audio.dispatchEvent(new Event("loadedmetadata")); await tick();
  expect(audio.currentTime).toBe(42); player.toggle(); finish(); await tick();
  expect(audio.paused).toBe(true); expect(player.playing).toBe(false);
});

it("never applies a late refreshed URL after switching tracks", async () => {
  const { player } = await import("../src/lib/player"); await player.setQueue([song(), song("b")], 0);
  let finish!: (value: string) => void;
  vi.mocked(invoke).mockImplementation((name, args) => name === "music_play_url" && args?.id === "a"
    ? new Promise(resolve => { finish = resolve as typeof finish; }) : Promise.resolve(name === "music_play_url" ? "http://127.0.0.1:32100/media/b" : ""));
  (player.audio as unknown as AudioStub).fail(); await player.playAt(1);
  finish("http://127.0.0.1:32100/media/late"); await tick();
  expect(player.audio.src).toMatch(/\/b$/); expect(player.song?.id).toBe("b"); expect(player.error).toBe("");
});

it("only refreshes stalled playback after eight seconds without progress", async () => {
  const { player } = await import("../src/lib/player"); await player.setQueue([song()], 0);
  const audio = player.audio as unknown as AudioStub;
  audio.dispatchEvent(new Event("stalled")); await vi.advanceTimersByTimeAsync(7900); expect(urlCalls()).toHaveLength(1);
  audio.currentTime = 8; await vi.advanceTimersByTimeAsync(100); expect(urlCalls()).toHaveLength(1);
  audio.dispatchEvent(new Event("waiting"));
  await vi.advanceTimersByTimeAsync(8000); expect(urlCalls()).toHaveLength(2); expect(audio.currentTime).toBe(8);
});

it("ignores paused stalls and local or decoding errors for URL recovery", async () => {
  const { player } = await import("../src/lib/player"); await player.setQueue([song()], 0);
  const audio = player.audio as unknown as AudioStub; player.toggle(); audio.dispatchEvent(new Event("stalled"));
  await vi.advanceTimersByTimeAsync(20000); expect(urlCalls()).toHaveLength(1);
  audio.fail(3); await tick(); expect(urlCalls()).toHaveLength(1);
  await player.setQueue([{ ...song("local", "local"), localUrl: "blob:fixture" }], 0);
  audio.fail(); await tick(); expect(urlCalls()).toHaveLength(1);
});

it("bounds repeated network failures to two fresh resolves per playback", async () => {
  const { player } = await import("../src/lib/player"); await player.setQueue([song()], 0);
  const audio = player.audio as unknown as AudioStub;
  for (let i = 0; i < 5; i++) { audio.fail(); await tick(); }
  expect(urlCalls()).toHaveLength(3); expect(player.loading).toBe(false); expect(player.error).toContain("多次中断");
  expect(player.playing).toBe(false);
});

it("times out missing metadata, stops retrying and cleans up after disposal", async () => {
  const { player } = await import("../src/lib/player"); await player.setQueue([song()], 0);
  const audio = player.audio as unknown as AudioStub; audio.autoMetadata = false;
  audio.fail(); await tick(); await vi.advanceTimersByTimeAsync(30001);
  expect(urlCalls()).toHaveLength(3); expect(player.loading).toBe(false); expect(player.error).toContain("获取播放地址失败");
  player.dispose(); expect(vi.getTimerCount()).toBe(0);
});

it("distinguishes copyright, missing URL and pricing without guessing from VIP", async () => {
  const { playbackErrorMessage, MusicError } = await import("../src/lib/music/errors");
  expect(playbackErrorMessage(new MusicError("copyright_restricted", "upstream"))).toBe("暂无版权");
  expect(playbackErrorMessage(new MusicError("unavailable", "404"))).toContain("获取播放地址失败");
  const { player } = await import("../src/lib/player");
  vi.mocked(invoke).mockImplementation(name => Promise.resolve(name === "music_play_url" ? { audio_url_present: false, url: null } : ""));
  await player.setQueue([{ ...song(), fee: 1 }], 0); expect(player.error).not.toContain("暂无版权");
});

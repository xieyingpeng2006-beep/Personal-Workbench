import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { Song } from "../src/lib/player";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 0; paused = true; error = null;
  play = vi.fn(async () => { this.paused = false; });
  pause() { this.paused = true; }
}
const song = (id: string, source = "netease"): Song => ({ id, source, name: id, artist: "artist", album: "", pic: "", durationMs: 0 });
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
beforeEach(() => { vi.resetModules(); vi.resetAllMocks(); vi.stubGlobal("Audio", AudioStub); });
afterEach(() => vi.unstubAllGlobals());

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

  it("does not start fallback search after an obsolete Kugou request fails", async () => {
    const old = deferred<string>();
    vi.mocked(invoke).mockImplementation((name) => name === "music_play_url" ? old.promise : Promise.resolve());
    const { player } = await import("../src/lib/player");
    const a = player.playSong(song("a", "kugou"));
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

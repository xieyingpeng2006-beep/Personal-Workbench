import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { Song } from "../src/lib/player";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 30; readyState = 1;
  paused = true; ended = false; error = null;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; this.ended = false; }
  play = vi.fn(async () => { this.paused = false; });
  pause() { this.paused = true; }
}
const song = (id: string, source = "netease"): Song => ({ id, source, name: id, artist: "", album: "", pic: "", durationMs: 30000 });
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
beforeEach(() => { vi.resetModules(); vi.resetAllMocks(); localStorage.clear(); vi.stubGlobal("Audio", AudioStub); });
afterEach(async () => { (await import("../src/lib/player")).player.dispose(); vi.unstubAllGlobals(); });

it("control: natural end advances when identity has not changed", async () => {
  vi.mocked(invoke).mockResolvedValue("");
  const { player } = await import("../src/lib/player");
  await player.setQueue(["first", "next"].map(id => ({ ...song(id, "local"), localUrl: `blob:${id}` })), 0);
  const audio = player.audio as unknown as AudioStub;
  audio.currentTime = audio.duration; audio.ended = true; audio.paused = true;
  audio.dispatchEvent(new Event("ended")); await flush();
  expect(player.song?.id).toBe("next");
});

it("A05: natural end should advance after the current local ID is merged", async () => {
  vi.mocked(invoke).mockResolvedValue("");
  const { player } = await import("../src/lib/player");
  const tracks = ["loser", "next"].map(id => ({ ...song(id, "local"), localUrl: `blob:${id}` }));
  await player.setQueue(tracks, 0);
  player.remapLocalTracks({ loser: "keeper" });
  expect(player.song?.id).toBe("keeper");
  const audio = player.audio as unknown as AudioStub;
  audio.currentTime = audio.duration; audio.ended = true; audio.paused = true;
  audio.dispatchEvent(new Event("ended")); await flush();
  expect(player.song?.id).toBe("next");
});

it("A06: Play should retry after cancelling an in-flight URL request", async () => {
  let complete!: (url: string) => void;
  const pending = new Promise<string>(resolve => { complete = resolve; });
  vi.mocked(invoke).mockImplementation(name => name === "music_play_url" ? pending : Promise.resolve(""));
  const { player } = await import("../src/lib/player");
  const starting = player.setQueue([song("a")], 0);
  await flush(); player.toggle();
  complete("cancelled-url"); await starting;
  const before = vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_play_url").length;
  player.toggle(); await flush();
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_play_url").length).toBe(before + 1);
});

it("A05: a merge during resolution keeps the new identity and coalesces playback", async () => {
  vi.mocked(invoke).mockResolvedValue("");
  const { musicService } = await import("../src/lib/music/service");
  const { fromSong } = await import("../src/lib/music/bridge");
  const { player } = await import("../src/lib/player");
  const original = { ...song("loser", "local"), localUrl: "blob:loser" };
  let finish!: (value: Awaited<ReturnType<typeof musicService.resolvePlayback>>) => void;
  const resolve = vi.spyOn(musicService, "resolvePlayback").mockReturnValueOnce(new Promise(done => { finish = done; }));
  const starting = player.setQueue([original, { ...song("next", "local"), localUrl: "blob:next" }], 0);
  player.remapLocalTracks({ loser: "keeper" });
  const repeated = player.playSong(player.song!);
  expect(resolve).toHaveBeenCalledOnce();
  finish({ requestedRef: fromSong(original).ref, resolvedTrack: fromSong(original), url: "blob:loser" });
  await Promise.all([starting, repeated]);
  expect(player.displaySong?.id).toBe("keeper");
  const audio = player.audio as unknown as AudioStub;
  audio.currentTime = audio.duration; audio.ended = true; audio.paused = true;
  audio.dispatchEvent(new Event("ended")); await flush();
  expect(player.song?.id).toBe("next");
});

import { Profiler } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 120; paused = true; error = null;
  ended = false;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; this.ended = false; }
  play = vi.fn(async () => { this.paused = false; this.dispatchEvent(new Event("play")); });
  pause() { this.paused = true; this.dispatchEvent(new Event("pause")); }
}
beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks(); vi.stubGlobal("Audio", AudioStub);
  vi.mocked(invoke).mockImplementation((name) => Promise.resolve(name === "music_play_url" ? "url" : name === "music_lyric" ? "[00:00]first\n[00:30]second" : false));
});
afterEach(async () => { cleanup(); (await import("../src/lib/player")).player.dispose(); vi.unstubAllGlobals(); });

it("time updates render progress without rerendering queue, controls or unchanged lyrics", async () => {
  const { player } = await import("../src/lib/player");
  const { MusicProgress, MusicLyrics, MusicQueue, MusicControls } = await import("../src/components/music/PlayerParts");
  await player.setQueue([{ id: "a", source: "netease", name: "song", artist: "artist", album: "", pic: "", durationMs: 120000 }], 0);
  // Lyrics load independently of audio; wait for that result before profiling it.
  await vi.waitFor(() => expect(player.lyrics).toContain("second"));
  const progress = vi.fn(), lyrics = vi.fn(), queue = vi.fn(), controls = vi.fn();
  render(<>
    <Profiler id="progress" onRender={progress}><MusicProgress /></Profiler>
    <Profiler id="lyrics" onRender={lyrics}><MusicLyrics /></Profiler>
    <Profiler id="queue" onRender={queue}><MusicQueue open onClose={() => {}} /></Profiler>
    <Profiler id="controls" onRender={controls}><MusicControls onToggleList={() => {}} /></Profiler>
  </>);
  const counts = [lyrics.mock.calls.length, queue.mock.calls.length, controls.mock.calls.length];
  for (const time of [1, 2, 3, 4]) {
    act(() => { player.audio.currentTime = time; player.audio.dispatchEvent(new Event("timeupdate")); });
  }
  expect(progress.mock.calls.length).toBeGreaterThan(1);
  expect([lyrics.mock.calls.length, queue.mock.calls.length, controls.mock.calls.length]).toEqual(counts);
  act(() => { player.audio.currentTime = 31; player.audio.dispatchEvent(new Event("timeupdate")); });
  expect(lyrics.mock.calls.length).toBeGreaterThan(counts[0]);
  expect(screen.getByText("second").classList.contains("on")).toBe(true);
});

it("unmounting UI unsubscribes without stopping the singleton audio", async () => {
  const { player } = await import("../src/lib/player");
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  const subscribe = player.sub.bind(player);
  const unsubscribes: ReturnType<typeof vi.fn>[] = [];
  vi.spyOn(player, "sub").mockImplementation((listener) => {
    const remove = vi.fn(subscribe(listener));
    unsubscribes.push(remove);
    return remove;
  });
  const { unmount } = render(<MusicPlayer open onClose={() => {}} />);
  await act(async () => { await player.setQueue([{ id: "a", source: "netease", name: "song", artist: "", album: "", pic: "", durationMs: 120000 }], 0); });
  const audio = player.audio;
  unmount();
  expect(unsubscribes.length).toBeGreaterThan(1);
  for (const remove of unsubscribes) expect(remove).toHaveBeenCalledOnce();
  expect(audio.paused).toBe(false);
  act(() => { audio.currentTime = 10; audio.dispatchEvent(new Event("timeupdate")); });
  expect(document.querySelector(".mp-mask")).toBeNull();
});

it("account save success invalidates URLs; failed saves retain them", async () => {
  const { player } = await import("../src/lib/player");
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  const clear = vi.spyOn(player, "invalidateUrls");
  render(<MusicPlayer open onClose={() => {}} />);
  await act(async () => {});
  fireEvent.click(screen.getByTitle("账号登录（网易云解锁 VIP / 酷狗提升直链成功率）"));
  fireEvent.change(screen.getByPlaceholderText("网页版 Cookie 里的 MUSIC_U 值"), { target: { value: "test-only-cookie" } });
  vi.mocked(invoke).mockRejectedValueOnce(new Error("save failed"));
  await act(async () => { fireEvent.click(screen.getAllByText("保存")[0]); });
  expect(clear).not.toHaveBeenCalled(); expect(screen.getByRole("alert").textContent).toContain("save failed");
  await act(async () => { fireEvent.click(screen.getAllByText("保存")[0]); });
  expect(clear).toHaveBeenCalledOnce();
});

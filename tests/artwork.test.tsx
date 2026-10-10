import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { Song } from "../src/lib/player";
import type { LibraryTrack } from "../src/lib/music/library";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 100; paused = true; ended = false; error = null;
  load = vi.fn(() => { this.currentTime = 0; });
  removeAttribute = vi.fn(() => { this.src = ""; });
  play = vi.fn(async () => { this.paused = false; this.dispatchEvent(new Event("play")); });
  pause = vi.fn(() => { this.paused = true; this.dispatchEvent(new Event("pause")); });
}
class ImageStub {
  static instances: ImageStub[] = [];
  onload: (() => void) | null = null; onerror: (() => void) | null = null;
  src = ""; decode = vi.fn(async () => {}); removeAttribute = vi.fn(() => { this.src = ""; });
  constructor() { ImageStub.instances.push(this); }
}
const song = (id: string): Song => ({ source: "local", id, name: id, artist: "artist", album: "album", pic: "", durationMs: 100000 });
const track = (id = "a"): LibraryTrack => ({ id, canonical_path: "C:\\music\\song.mp3", title: id, artists: ["artist"], album: "album", duration_ms: 100000, availability: "available", lyric_path: null, cover_key: "key.png", cover_source: "embedded", cover_edited: false });
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
function deferred<T>() { let resolve!: (value: T) => void, reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks(); localStorage.clear(); vi.stubGlobal("Audio", AudioStub); vi.stubGlobal("Image", ImageStub); ImageStub.instances = [];
  vi.mocked(invoke).mockImplementation(async (name, args) => name === "library_resolve_playback" ? { url: "https://asset/audio", track: track((args as {trackId: string}).trackId) }
    : name === "library_lyric" ? { status: "available", lrc: "[00:00]words" } : name === "library_resolve_cover" ? "https://asset/cover.png" : undefined);
});
afterEach(async () => { cleanup(); (await import("../src/lib/player")).player.dispose(); vi.unstubAllGlobals(); });

it("starts audio without waiting for a local cover and updates the unified display metadata later", async () => {
  const pending = deferred<string>();
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_resolve_cover" ? pending.promise : fallback(name, args));
  const { player } = await import("../src/lib/player"); await player.setQueue([song("a")], 0);
  expect(player.playing).toBe(true); expect(player.audio.src).toBe("https://asset/audio"); expect(player.coverUrl).toBe("");
  pending.resolve("https://asset/a.png"); await flush(); expect(player.coverUrl).toBe("https://asset/a.png"); expect(player.displaySong?.pic).toBe(player.coverUrl);
  const { fromSong } = await import("../src/lib/music/bridge"); expect(fromSong(player.displaySong!).coverUrl).toBe(player.coverUrl);
});
it("ignores old cover successes after a track switch", async () => {
  const old = deferred<string>(); const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_resolve_cover" && (args as {trackId: string}).trackId === "a" ? old.promise : fallback(name, args));
  const { player } = await import("../src/lib/player"); await player.setQueue([song("a"), song("b")], 0); await player.playAt(1);
  old.resolve("https://asset/old.png"); await flush(); expect(player.displaySong?.id).toBe("b"); expect(player.coverUrl).toBe("https://asset/cover.png");
});
it("degrades failed covers while keeping audio playing and clears an old image on none", async () => {
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_resolve_cover" ? Promise.reject(new Error("missing cover")) : fallback(name, args));
  const { player } = await import("../src/lib/player"); await player.setQueue([song("a")], 0); await flush();
  expect(player.playing).toBe(true); expect(player.error).toBe(""); expect(player.coverError).toContain("missing cover"); expect(player.coverUrl).toBe("");
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_resolve_cover" ? Promise.resolve(null) : fallback(name, args));
  await player.refreshCover(); expect(player.coverError).toBe(""); expect(player.coverUrl).toBe("");
});
it("refreshes a saved cover without changing Audio src seek pause intent or rereading lyrics", async () => {
  const { player } = await import("../src/lib/player"); await player.setQueue([song("a")], 0); await flush(); player.seek(42); player.toggle();
  const audio = player.audio; const loads = vi.mocked(audio.load).mock.calls.length; const lyrics = vi.mocked(invoke).mock.calls.filter(([name]) => name === "library_lyric").length;
  const { libraryTrack } = await import("../src/lib/music/library"); player.updateLocalTrackMetadata(libraryTrack({ ...track(), cover_edited: true })); await flush();
  expect(player.audio).toBe(audio); expect(audio.currentTime).toBe(42); expect(player.playing).toBe(false); expect(vi.mocked(audio.load)).toHaveBeenCalledTimes(loads);
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "library_lyric")).toHaveLength(lyrics);
});
it("disposal cancels pending covers and late results cannot publish", async () => {
  const pending = deferred<string>(); const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_resolve_cover" ? pending.promise : fallback(name, args));
  const { player } = await import("../src/lib/player"); await player.setQueue([song("a")], 0); player.dispose(); pending.resolve("late"); await flush();
  expect(player.coverUrl).toBe(""); expect(player.audio.src).toBe(""); expect(invoke).toHaveBeenCalledWith("cancel_request", expect.any(Object));
});
it("keeps the default disc until decoding completes and cleans replaced image handlers", async () => {
  const { CoverImage } = await import("../src/components/music/CoverImage");
  const pending = deferred<void>(); const view = render(<CoverImage url="a.png" identity="a" />);
  const first = ImageStub.instances[0]; first.decode.mockReturnValue(pending.promise); await act(async () => first.onload?.());
  expect(screen.queryByAltText("专辑封面")).toBeNull();
  expect(screen.getByRole("status").textContent).toContain("封面加载中");
  view.rerender(<CoverImage url="b.png" identity="b" />); expect(first.onload).toBeNull(); expect(first.onerror).toBeNull(); expect(first.src).toBe("");
  await act(async () => { pending.resolve(); await flush(); }); expect(screen.queryByAltText("专辑封面")).toBeNull();
  await act(async () => { ImageStub.instances[1].onload?.(); await flush(); }); expect(screen.getByAltText("专辑封面").getAttribute("src")).toBe("b.png");
  view.rerender(<CoverImage url="" identity="none" />); expect(screen.queryByAltText("专辑封面")).toBeNull();
  expect(view.container.querySelector('[data-artwork-state="empty"]')).toBeTruthy();
});
it("failed image decoding retains the default disc", async () => {
  const { CoverImage } = await import("../src/components/music/CoverImage"); const view = render(<CoverImage url="bad.png" identity="a" />);
  await act(async () => { ImageStub.instances[0].decode.mockRejectedValueOnce(new Error("bad")); ImageStub.instances[0].onload?.(); await flush(); });
  expect(screen.queryByAltText("专辑封面")).toBeNull(); expect(view.container.querySelector(".mp-disc-holes")).toBeTruthy();
  expect(view.container.querySelector('[data-artwork-state="error"]')?.textContent).toContain("封面暂不可用");
  expect(screen.queryByRole("status")).toBeNull();
});
it("clears stale album backgrounds immediately and ignores replaced or failed decode without touching playback", async () => {
  const { player } = await import("../src/lib/player"); await player.setQueue([song("a")], 0); await flush(); player.seek(42); player.toggle();
  const audio = player.audio, src = audio.src, queue = player.queue, loads = vi.mocked(audio.load).mock.calls.length;
  const { AlbumBackdrop } = await import("../src/components/music/CoverImage");
  const view = render(<AlbumBackdrop url="first.png" identity="a" />);
  await act(async () => { ImageStub.instances[0].onload?.(); await flush(); });
  expect((view.container.firstChild as HTMLElement).style.backgroundImage).toContain("first.png");
  view.rerender(<AlbumBackdrop url="old.png" identity="b" />);
  expect((view.container.firstChild as HTMLElement).style.backgroundImage).toBe("");
  const old = ImageStub.instances[1], pending = deferred<void>(); old.decode.mockReturnValue(pending.promise);
  await act(async () => old.onload?.());
  view.rerender(<AlbumBackdrop url="next.png" identity="c" />);
  expect(old.onload).toBeNull(); expect(old.src).toBe("");
  await act(async () => { ImageStub.instances[2].onload?.(); await flush(); pending.resolve(); await flush(); });
  expect((view.container.firstChild as HTMLElement).style.backgroundImage).toContain("next.png");
  view.rerender(<AlbumBackdrop url="bad.png" identity="d" />);
  await act(async () => ImageStub.instances[3].onerror?.());
  expect(view.container.querySelector('[data-artwork-state="error"]')).toBeTruthy();
  expect((view.container.firstChild as HTMLElement).style.backgroundImage).toBe("");
  view.rerender(<AlbumBackdrop url="" identity="e" />);
  expect(view.container.querySelector('[data-artwork-state="empty"]')).toBeTruthy();
  expect(player.audio).toBe(audio); expect(audio.src).toBe(src); expect(audio.currentTime).toBe(42); expect(audio.paused).toBe(true);
  expect(player.queue).toBe(queue); expect(vi.mocked(audio.load)).toHaveBeenCalledTimes(loads);
});
it("manual cover selection remains pending until metadata save and failure retains the selection", async () => {
  const { LibraryMetadataEditor } = await import("../src/components/music/LibraryDialog");
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((name, args) => name === "library_pick_cover" ? Promise.resolve({ token: "chosen", url: "https://asset/preview.png" }) : fallback(name, args));
  const save = vi.fn().mockRejectedValueOnce(new Error("disk full")).mockResolvedValue(undefined), close = vi.fn();
  render(<LibraryMetadataEditor track={track()} onSave={save} onClose={close} />);
  await act(async () => { fireEvent.click(screen.getByText("更换封面")); await flush(); });
  expect(save).not.toHaveBeenCalled(); expect(screen.getByAltText("待保存封面")).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByText("保存")); await flush(); });
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ coverToken: "chosen" })); expect(close).not.toHaveBeenCalled(); expect(screen.getByRole("alert").textContent).toContain("disk full");
  await act(async () => { fireEvent.click(screen.getByText("保存")); await flush(); }); expect(close).toHaveBeenCalledTimes(1);
});
it("cancelling the editor discards its pending artwork without saving", async () => {
  const { LibraryMetadataEditor } = await import("../src/components/music/LibraryDialog");
  vi.mocked(invoke).mockResolvedValue({ token: "chosen", url: "https://asset/preview.png" });
  const save = vi.fn(); const view = render(<LibraryMetadataEditor track={track()} onSave={save} onClose={vi.fn()} />);
  await act(async () => { fireEvent.click(screen.getByText("更换封面")); await flush(); }); view.unmount(); await flush();
  expect(invoke).toHaveBeenCalledWith("library_discard_cover", { token: "chosen" }); expect(save).not.toHaveBeenCalled();
});

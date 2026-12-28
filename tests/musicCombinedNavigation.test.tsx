import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { Song } from "../src/lib/player";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));
// 与现有 MusicPlayer 交互用例一致：jsdom 首次加载播放器/歌单模块较慢，
// 并与其它测试文件并行争用 CPU，放宽单例预算（首条用例约 10–15 秒）。
vi.setConfig({ testTimeout: 60000 });

class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 180; readyState = 1; paused = true; ended = false; error: { code: number } | null = null;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; this.ended = false; this.error = null; }
  play = vi.fn(async () => { this.paused = false; this.dispatchEvent(new Event("play")); });
  pause() { this.paused = true; this.dispatchEvent(new Event("pause")); }
}

const PLAYLIST = { id: "playlist-1", name: "综合测试歌单", track_count: 5, combined: true };

const onlineSong = (id: string, source: "netease" | "kugou" | "qqmusic", name: string): Song => ({
  id, source, name, artist: `${source}歌手`, album: "", pic: "", durationMs: 200000,
});
const SONGS: Song[] = [
  { id: "local-baby", source: "local", name: "Baby", artist: "本地歌手", album: "", pic: "", durationMs: 180000 },
  onlineSong("ne-freedom", "netease", "自由的你"),
  onlineSong("kg-moon", "kugou", "一样的月光"),
  onlineSong("kg-alone", "kugou", "一个人想着一个人"),
  { id: "local-cry", source: "local", name: "Baby Don't Cry", artist: "本地歌手", album: "", pic: "", durationMs: 190000 },
];
const ROWS = SONGS.map((song, index) => ({ id: `item-${index}`, song, valid: true, reason: null }));
const libraryTrack = (song: Song) => ({
  id: song.id, canonical_path: `D:/Music/${song.id}.mp3`, title: song.name, artists: [song.artist],
  album: "", duration_ms: song.durationMs, availability: "available", lyric_path: null,
});

const stage = () => document.querySelector<HTMLElement>(".music-stage");
const localLibrary = () => document.querySelector(".mp-library");
const playlistPage = () => document.querySelector(".local-playlist-page");
const tab = (name: string) => screen.getByRole("button", { name, exact: true });
const currentQueueRow = () => document.querySelector(".mp-queue-item.on");

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal("Audio", AudioStub);
  localStorage.clear();
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    switch (command) {
      case "music_account_status": return { status: "unverified", configured: true };
      case "playlist_list": return [PLAYLIST];
      case "playlist_items": return ROWS;
      case "library_list": return { roots: [], tracks: SONGS.filter(song => song.source === "local").map(libraryTrack) };
      case "music_play_url": return `https://example.invalid/${String(args?.id)}.mp3`;
      case "library_resolve_playback": {
        const track = SONGS.find(song => song.id === args?.trackId)!;
        return { url: `blob:${track.id}`, track: libraryTrack(track) };
      }
      case "library_resolve_cover": return null;
      case "music_lyric": return "";
      case "library_lyric": return { status: "none", lrc: "" };
      default: return false;
    }
  });
});

afterEach(async () => {
  cleanup();
  (await import("../src/lib/player")).player.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** 打开音乐播放器，再经由「我的歌单 → 综合歌单」打开综合歌单详情。 */
async function openCombinedDetail() {
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  render(<MusicPlayer open onClose={vi.fn()} />);
  await act(async () => {});
  fireEvent.click(tab("我的歌单"));
  fireEvent.click(await screen.findByRole("tab", { name: "综合歌单" }));
  const row = await screen.findByText(PLAYLIST.name);
  fireEvent.click(row.closest("button")!);
  await screen.findByRole("region", { name: "综合歌单详情" });
  await screen.findByRole("button", { name: "播放 自由的你" });
  return { player: (await import("../src/lib/player")).player };
}

describe("combined queue navigation keeps the current playback page", () => {
  it("stays on the combined playlist detail page when prev/next crosses sources", async () => {
    const { player } = await openCombinedDetail();

    fireEvent.click(screen.getByRole("button", { name: "播放 自由的你" }));
    await waitFor(() => expect(player.song?.id).toBe("ne-freedom"));
    await act(async () => {});

    // 上一首：网易云 → 本地的 Baby，应留在综合歌单详情而不是本地曲库。
    await act(async () => { player.prev(); });
    await waitFor(() => expect(player.song?.id).toBe("local-baby"));
    expect(playlistPage()).toBeTruthy();
    expect(localLibrary()).toBeNull();
    expect(screen.getByRole("region", { name: "综合歌单详情" })).toBeTruthy();

    // 下一首：回到网易云，仍留在详情页。
    await act(async () => { player.next(); });
    await waitFor(() => expect(player.song?.id).toBe("ne-freedom"));
    expect(playlistPage()).toBeTruthy();
    expect(localLibrary()).toBeNull();

    // 再往后跨到酷狗、再到本地：详情页保持不动。
    await act(async () => { player.next(); });
    await waitFor(() => expect(player.song?.id).toBe("kg-moon"));
    await act(async () => { player.next(); player.next(); });
    await waitFor(() => expect(player.song?.id).toBe("local-cry"));
    expect(playlistPage()).toBeTruthy();
    expect(localLibrary()).toBeNull();

    // 显式点击来源 tab 才会离开详情页并进入本地曲库（既有导航行为）。
    fireEvent.click(tab("本地曲库"));
    expect(playlistPage()).toBeNull();
    expect(localLibrary()).toBeTruthy();
    expect(tab("本地曲库").getAttribute("aria-pressed")).toBe("true");
  });

  it("quick-playing a combined playlist shows now-playing instead of the local library", async () => {
    const { MusicPlayer } = await import("../src/components/MusicPlayer");
    const { player } = await import("../src/lib/player");
    render(<MusicPlayer open onClose={vi.fn()} />);
    await act(async () => {});
    fireEvent.click(tab("我的歌单"));
    fireEvent.click(await screen.findByRole("tab", { name: "综合歌单" }));
    const quick = await screen.findByRole("button", { name: "快捷播放歌单 综合测试歌单" });
    fireEvent.click(quick);
    await waitFor(() => expect(player.song?.id).toBe("local-baby"));
    await act(async () => {});

    // 起播首曲来自本地，但这是综合歌单的 now-playing，不应被本地曲库遮住。
    expect(stage()?.hasAttribute("hidden")).toBe(false);
    expect(localLibrary()).toBeNull();

    // 从本地首曲切到网易云再切到酷狗，仍保持 now-playing 而不是来源首页。
    await act(async () => { player.next(); });
    await waitFor(() => expect(player.song?.id).toBe("ne-freedom"));
    await act(async () => { player.next(); });
    await waitFor(() => expect(player.song?.id).toBe("kg-moon"));
    expect(stage()?.hasAttribute("hidden")).toBe(false);
    expect(localLibrary()).toBeNull();
  });

  it("keeps the now-playing stage when prev/next crosses sources in a normal mixed queue", async () => {
    const { player } = await import("../src/lib/player");
    const { MusicPlayer } = await import("../src/components/MusicPlayer");
    await player.playPlaylist(SONGS, 1, true);
    render(<MusicPlayer open onClose={vi.fn()} />);
    await act(async () => {});

    expect(stage()?.hasAttribute("hidden")).toBe(false);
    expect(localLibrary()).toBeNull();

    // 上一首：网易云 → 本地 Baby。当前曲来源变了，但页面应保持 now-playing。
    await act(async () => { player.prev(); });
    await waitFor(() => expect(player.song?.id).toBe("local-baby"));
    expect(stage()?.hasAttribute("hidden")).toBe(false);
    expect(localLibrary()).toBeNull();
    // 浏览来源没有被“正在播放的歌曲来源”带走。
    expect(tab("网易云").getAttribute("aria-pressed")).toBe("true");

    // 队列抽屉仍显示综合队列与正确的当前行/来源标签，不受导航修复影响。
    fireEvent.click(screen.getByTitle("播放队列"));
    expect(await screen.findByText("综合 · 播放队列（5）")).toBeTruthy();
    expect(document.querySelectorAll(".mp-queue-item")).toHaveLength(5);
    expect(currentQueueRow()?.textContent).toContain("Baby");
    fireEvent.click(screen.getByRole("button", { name: "关闭抽屉" }));

    // 下一首：本地 → 网易云 → 酷狗，同样不跳来源首页。
    await act(async () => { player.next(); });
    await waitFor(() => expect(player.song?.id).toBe("ne-freedom"));
    await act(async () => { player.next(); });
    await waitFor(() => expect(player.song?.id).toBe("kg-moon"));
    expect(stage()?.hasAttribute("hidden")).toBe(false);
    expect(localLibrary()).toBeNull();

    // 继续跨到另一首酷狗和本地曲目，然后回到开头，舞台始终是当前播放页。
    await act(async () => { player.next(); player.next(); });
    await waitFor(() => expect(player.song?.id).toBe("local-cry"));
    await act(async () => { player.next(); });
    await waitFor(() => expect(player.song?.id).toBe("local-baby"));
    expect(stage()?.hasAttribute("hidden")).toBe(false);
    expect(localLibrary()).toBeNull();
  });

  it("manual source tabs still browse the local library and online source home", async () => {
    const { player } = await import("../src/lib/player");
    const { MusicPlayer } = await import("../src/components/MusicPlayer");
    await player.playPlaylist(SONGS, 1, true);
    render(<MusicPlayer open onClose={vi.fn()} />);
    await act(async () => {});

    // 手动点“本地曲库”才会显示曲库。
    fireEvent.click(tab("本地曲库"));
    expect(localLibrary()).toBeTruthy();
    expect(tab("本地曲库").getAttribute("aria-pressed")).toBe("true");
    // 已进入本地曲库浏览后，跨来源切歌不把用户强行拉回舞台（既有浏览状态保留）。
    await act(async () => { player.next(); });
    await waitFor(() => expect(player.song?.id).toBe("kg-moon"));
    expect(localLibrary()).toBeTruthy();

    // 手动点在线来源 tab 仍切到来源首页（搜索框 + 舞台），不再显示本地曲库。
    fireEvent.click(tab("网易云"));
    expect(localLibrary()).toBeNull();
    expect(tab("网易云").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByPlaceholderText("搜索网易云歌曲…")).toBeTruthy();
    expect(stage()?.hasAttribute("hidden")).toBe(false);

    // 在线来源首页里再由 prev/next 跨到本地，仍留在当前页面，不跳本地曲库。
    await act(async () => { player.prev(); });
    await waitFor(() => expect(player.song?.id).toBe("ne-freedom"));
    await act(async () => { player.prev(); });
    await waitFor(() => expect(player.song?.id).toBe("local-baby"));
    expect(localLibrary()).toBeNull();
    expect(screen.getByPlaceholderText("搜索网易云歌曲…")).toBeTruthy();
  });

  it("returns from the combined playlist detail to the playlist drawer and local library", async () => {
    await openCombinedDetail();
    fireEvent.click(screen.getByRole("button", { name: "← 返回我的歌单" }));
    const drawer = await screen.findByRole("dialog", { name: "我的歌单" });
    expect(within(drawer).getByRole("tab", { name: "综合歌单" }).getAttribute("aria-selected")).toBe("true");
    expect(playlistPage()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "关闭抽屉" }));
    await waitFor(() => expect(localLibrary()).toBeTruthy());
  });

  it("keeps following single-source queues and local library browsing as before", async () => {
    const { player } = await import("../src/lib/player");
    const { MusicPlayer } = await import("../src/components/MusicPlayer");
    const secondNetease = { ...SONGS[1], id: "ne-second", name: "网易第二首" };
    await player.playPlaylist([SONGS[1], secondNetease], 0);
    expect(player.mixedQueue).toBe(false);
    render(<MusicPlayer open onClose={vi.fn()} />);
    await act(async () => {});
    expect(tab("网易云").getAttribute("aria-pressed")).toBe("true");
    expect(stage()?.hasAttribute("hidden")).toBe(false);
    expect(localLibrary()).toBeNull();

    await act(async () => { player.next(); });
    await waitFor(() => expect(player.song?.id).toBe("ne-second"));
    expect(tab("网易云").getAttribute("aria-pressed")).toBe("true");
    expect(stage()?.hasAttribute("hidden")).toBe(false);

    // 切到单源本地队列时，沿用“跟随活动来源”的既有行为，显示本地曲库。
    await act(async () => { await player.playPlaylist([SONGS[0], SONGS[4]], 0); });
    expect(player.mixedQueue).toBe(false);
    expect(tab("本地曲库").getAttribute("aria-pressed")).toBe("true");
    expect(localLibrary()).toBeTruthy();

    // 手动浏览在线来源后，同源队列继续切歌不会把用户拉回本地曲库。
    fireEvent.click(tab("网易云"));
    expect(localLibrary()).toBeNull();
    await act(async () => { player.next(); });
    await waitFor(() => expect(player.song?.id).toBe("local-cry"));
    expect(localLibrary()).toBeNull();
    expect(tab("网易云").getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps the local library when a one-shot song is inserted into a local queue", async () => {
    const { player } = await import("../src/lib/player");
    const { MusicPlayer } = await import("../src/components/MusicPlayer");
    await player.setQueue([SONGS[0], SONGS[4]], 0);
    render(<MusicPlayer open onClose={vi.fn()} />);
    await act(async () => {});
    expect(localLibrary()).toBeTruthy();
    expect(tab("本地曲库").getAttribute("aria-pressed")).toBe("true");

    // 在本地曲库“一次性插播”在线歌曲：当前歌曲未变，不应被带走而隐藏曲库。
    await act(async () => { player.insertOneShot([SONGS[1]]); });
    expect(player.mixedQueue).toBe(true);
    expect(player.song?.id).toBe("local-baby");
    expect(localLibrary()).toBeTruthy();
  });

  it("closing and reopening the player keeps the mixed now-playing page instead of the library", async () => {
    const { player } = await import("../src/lib/player");
    const { MusicPlayer } = await import("../src/components/MusicPlayer");
    await player.playPlaylist(SONGS, 1, true);
    const view = render(<MusicPlayer open onClose={vi.fn()} />);
    await act(async () => {});
    await act(async () => { player.prev(); });
    await waitFor(() => expect(player.song?.id).toBe("local-baby"));
    expect(stage()?.hasAttribute("hidden")).toBe(false);
    expect(localLibrary()).toBeNull();
    const audio = player.audio;

    view.rerender(<MusicPlayer open={false} onClose={vi.fn()} />);
    expect(screen.getByLabelText("全局播放控制")).toBeTruthy();
    view.rerender(<MusicPlayer open onClose={vi.fn()} />);
    await act(async () => {});
    expect(stage()?.hasAttribute("hidden")).toBe(false);
    expect(localLibrary()).toBeNull();
    expect(player.audio).toBe(audio);
  });
});

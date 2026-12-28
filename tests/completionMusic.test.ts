import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { Song } from "../src/lib/player";
import { readResumeState, writeResumeState } from "../src/lib/playerSession";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 180; readyState = 1; paused = true; ended = false; error: { code: number } | null = null;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; this.ended = false; this.error = null; }
  play = vi.fn(async () => { this.paused = false; this.dispatchEvent(new Event("play")); });
  pause() { this.paused = true; this.dispatchEvent(new Event("pause")); }
}

const savedSong = (id: string, source = "local", extra: Record<string, unknown> = {}) => ({
  id, source, name: `name-${id}`, artist: "歌手", album: "专辑",
  pic: `https://cover.example/${id}`, durationMs: 180000, ...extra,
});

function emptyQueues() {
  return { temporary: [] as unknown[], netease: [] as unknown[], kugou: [] as unknown[], qqmusic: [] as unknown[], local: [] as unknown[], mixed: [] as unknown[] };
}
function emptyIndexes() {
  return { temporary: -1, netease: -1, kugou: -1, qqmusic: -1, local: -1, mixed: -1 };
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal("Audio", AudioStub);
  localStorage.clear();
});

afterEach(async () => {
  cleanup();
  (await import("../src/lib/player")).player.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("completion review M08 resume snapshot cleaning", () => {
  afterEach(() => localStorage.clear());

  it("keeps durable metadata only, dropping temporary URLs, malformed entries and wrong-source rows", () => {
    const queues = {
      ...emptyQueues(),
      netease: [
        savedSong("n1", "netease", { durationMs: "bad", fee: 1, evil: "drop" }),
        savedSong("b1", "netease", { localUrl: "blob:b1" }),
        savedSong("wrong", "local"),
        null,
        "garbage",
        { id: "x" },
      ],
      local: [
        savedSong("a"),
        savedSong("blob", "local", { localUrl: "blob:blob" }),
        { ...savedSong("c"), id: "https://example.com/c" },
        savedSong("d", "local", { durationMs: 48000, fee: 0 }),
      ],
      mixed: [
        savedSong("m1", "netease"),
        savedSong("m2", "local", { localUrl: "blob:m2" }),
        savedSong("m3", "local"),
        savedSong("m4", "kugou"),
      ],
    };
    const state = {
      queues,
      indexes: { ...emptyIndexes(), netease: 0, local: 3, mixed: 0 },
      source: "local", mode: "one", position: 33,
    };
    writeResumeState(state as Parameters<typeof writeResumeState>[0], () => false);
    const cleaned = readResumeState()!;
    expect(cleaned.source).toBe("local");
    expect(cleaned.mode).toBe("one");
    expect(cleaned.position).toBe(33);
    expect(cleaned.queues.local.map(song => song.id)).toEqual(["a", "d"]);
    expect(cleaned.indexes.local).toBe(1);
    expect(cleaned.queues.netease.map(song => song.id)).toEqual(["n1"]);
    expect(cleaned.indexes.netease).toBe(0);
    expect(cleaned.queues.mixed.map(song => song.id)).toEqual(["m1", "m3", "m4"]);
    expect(cleaned.indexes.mixed).toBe(0);
    expect(cleaned.queues.kugou).toEqual([]);
    expect(cleaned.queues.qqmusic).toEqual([]);
    expect(cleaned.queues.temporary).toEqual([]);

    const n1 = cleaned.queues.netease[0] as unknown as Record<string, unknown>;
    expect(n1.durationMs).toBe(0);
    expect(n1.fee).toBe(1);
    expect(n1.pic).toBe("");
    expect(n1.evil).toBeUndefined();
    expect(n1.localUrl).toBeUndefined();
    const d = cleaned.queues.local[1] as unknown as Record<string, unknown>;
    expect(d.durationMs).toBe(48000);
    expect(d.fee).toBeUndefined();
    expect(d.localUrl).toBeUndefined();
    const raw = localStorage.getItem("wb_music_resume_v1")!;
    expect(raw).not.toContain("blob:");
    expect(raw).not.toContain("https://");
    expect(raw).not.toContain("evil");
  });

  it("drops one-shot entries and resumes at the next durable entry with position cleared", () => {
    const oneShot = savedSong("X");
    const state = {
      queues: { ...emptyQueues(), local: [savedSong("A"), oneShot, savedSong("B"), savedSong("C")] },
      indexes: { ...emptyIndexes(), local: 1 },
      source: "local", mode: "shuffle", position: 42,
    };
    writeResumeState(state as Parameters<typeof writeResumeState>[0], song => song.id === "X");
    const cleaned = readResumeState()!;
    expect(cleaned.queues.local.map(song => song.id)).toEqual(["A", "B", "C"]);
    expect(cleaned.indexes.local).toBe(1);
    expect(cleaned.position).toBe(0);
    expect(cleaned.mode).toBe("shuffle");

    // 未播的尾部插播被过滤时，当前曲与进度保持不动。
    const tail = {
      ...state,
      queues: { ...emptyQueues(), local: [savedSong("A"), savedSong("B"), oneShot] },
      indexes: { ...emptyIndexes(), local: 1 },
      position: 10,
    };
    writeResumeState(tail as Parameters<typeof writeResumeState>[0], song => song.id === "X");
    const tailCleaned = readResumeState()!;
    expect(tailCleaned.queues.local.map(song => song.id)).toEqual(["A", "B"]);
    expect(tailCleaned.indexes.local).toBe(1);
    expect(tailCleaned.position).toBe(10);

    // 当前曲本身就是最后的插播：回到上一首可播项并清零进度。
    const last = {
      ...state,
      queues: { ...emptyQueues(), local: [savedSong("A"), oneShot] },
      indexes: { ...emptyIndexes(), local: 1 },
      position: 20,
    };
    writeResumeState(last as Parameters<typeof writeResumeState>[0], song => song.id === "X");
    const lastCleaned = readResumeState()!;
    expect(lastCleaned.queues.local.map(song => song.id)).toEqual(["A"]);
    expect(lastCleaned.indexes.local).toBe(0);
    expect(lastCleaned.position).toBe(0);
  });

  it("sanitizes malformed resume snapshots and clamps fallback indexes", () => {
    localStorage.setItem("wb_music_resume_v1", "{not-json");
    expect(readResumeState()).toBeNull();
    localStorage.setItem("wb_music_resume_v1", JSON.stringify({ source: "unknown", queues: {}, indexes: {}, mode: "all", position: 0 }));
    expect(readResumeState()).toBeNull();

    const a = savedSong("a"), b = savedSong("b");
    localStorage.setItem("wb_music_resume_v1", JSON.stringify({ source: "local", queues: { local: [a, b] }, indexes: { local: 99 }, mode: "weird", position: "bad" }));
    let cleaned = readResumeState()!;
    expect(cleaned.queues.local.map(song => song.id)).toEqual(["a", "b"]);
    expect(cleaned.indexes.local).toBe(1);
    expect(cleaned.position).toBe(0);
    expect(cleaned.mode).toBe("all");
    expect(cleaned.indexes.netease).toBe(-1);

    localStorage.setItem("wb_music_resume_v1", JSON.stringify({ source: "local", queues: { local: [a, b] }, indexes: {}, mode: "one", position: 8 }));
    cleaned = readResumeState()!;
    expect(cleaned.indexes.local).toBe(0);
    expect(cleaned.position).toBe(0);
    expect(cleaned.mode).toBe("one");

    localStorage.setItem("wb_music_resume_v1", JSON.stringify({ source: "local", queues: { local: "broken", netease: [savedSong("n", "netease")] }, indexes: { local: 0 }, mode: "all", position: 5 }));
    cleaned = readResumeState()!;
    expect(cleaned.queues.local).toEqual([]);
    expect(cleaned.queues.netease.map(song => song.id)).toEqual(["n"]);
    expect(cleaned.indexes.local).toBe(-1);
    expect(cleaned.indexes.netease).toBe(-1);
    expect(cleaned.position).toBe(0);

    localStorage.setItem("wb_music_resume_v1", JSON.stringify({ source: "local" }));
    cleaned = readResumeState()!;
    expect(cleaned.queues.local).toEqual([]);
    expect(cleaned.position).toBe(0);
  });
});

describe("completion review M08/M15 combined favorites availability", () => {
  type Availability = "available" | "missing" | "unreadable";
  let availability: Record<string, Availability>;
  let hidden: Set<string>;
  let verifyCalls: string[][];
  const libraryTrack = (id: string, title: string, state: Availability = "available") => ({
    id, canonical_path: `D:\\Music\\${title}.flac`, title, artists: ["歌手"], album: "专辑",
    duration_ms: 180000, availability: state, lyric_path: null, added_at: 1,
  });
  const favoriteSong = (id: string, source: Song["source"], name: string): Song => ({
    id, source, name, artist: "歌手", album: "专辑", pic: "", durationMs: 180000,
  });
  const center = () => {
    availability = { l1: "available", relink1: "available" };
    hidden = new Set();
    verifyCalls = [];
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "library_list") {
        const payload = args as { verifyIds?: string[] } | undefined;
        verifyCalls.push([...(payload?.verifyIds ?? [])]);
        const tracks = [
          libraryTrack("l1", "本地收藏曲", availability.l1),
          libraryTrack("relink1", "候选可用曲", availability.relink1),
        ].filter(track => !hidden.has(track.id));
        return { roots: [], tracks };
      }
      if (command === "playlist_list" || command === "playlist_items") return [];
      return null;
    });
  };
  beforeEach(center);
  afterEach(() => localStorage.clear());

  it("re-verifies local favorites on focus and wb-library-changed and offers relinking after an external move", async () => {
    const { addMusicFavorites, COMBINED_FAVORITES_ID } = await import("../src/lib/music/favorites");
    addMusicFavorites([
      favoriteSong("l1", "local", "本地收藏曲"),
      favoriteSong("n1", "netease", "在线收藏曲"),
    ]);
    const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
    render(createElement(LocalPlaylists, {
      initialPlaylist: { id: COMBINED_FAVORITES_ID, name: "综合收藏", track_count: 2, combined: true },
    }));

    await screen.findByText("本地收藏曲");
    await waitFor(() => expect((screen.getByRole("button", { name: "立即播放 本地收藏曲" }) as HTMLButtonElement).disabled).toBe(false));
    expect(verifyCalls.length).toBeGreaterThan(0);
    expect(verifyCalls.at(-1)).toEqual(["l1"]);

    // 文件被外部移动：焦点回到窗口后重验，并沿用同一 availability 结果。
    availability.l1 = "missing";
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect((screen.getByRole("button", { name: "立即播放 本地收藏曲" }) as HTMLButtonElement).disabled).toBe(true));
    expect(verifyCalls.at(-1)).toEqual(["l1"]);
    expect(screen.getByTitle("本地文件已失效，请重新导入或关联")).toBeTruthy();

    // 重新扫描后触发 wb-library-changed：同一条目恢复可用。
    availability.l1 = "available";
    await act(async () => { window.dispatchEvent(new Event("wb-library-changed")); });
    await waitFor(() => expect((screen.getByRole("button", { name: "立即播放 本地收藏曲" }) as HTMLButtonElement).disabled).toBe(false));
    expect(verifyCalls.at(-1)).toEqual(["l1"]);

    // 再次外部移动后重新关联到另一条可播曲目：收藏位置保留，新 id 重新核验。
    availability.l1 = "missing";
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect((screen.getByRole("button", { name: "立即播放 本地收藏曲" }) as HTMLButtonElement).disabled).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "更多歌曲操作 本地收藏曲" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "重新关联本地歌曲" }));
    const search = await screen.findByLabelText("搜索替换歌曲");
    fireEvent.change(search, { target: { value: "候选" } });
    fireEvent.click(await screen.findByRole("button", { name: /候选可用曲/ }));
    await waitFor(() => expect((screen.getByRole("button", { name: "立即播放 候选可用曲" }) as HTMLButtonElement).disabled).toBe(false));
    await waitFor(() => expect(verifyCalls.at(-1)).toEqual(["relink1"]));
    const stored = JSON.parse(localStorage.getItem("wb_music_favorites_v1") ?? "[]") as Array<{ key: string }>;
    expect(stored.map(entry => entry.key)).toContain("local:relink1");
    expect(stored.map(entry => entry.key)).not.toContain("local:l1");
  });

  it("uses the same verified availability from the drawer list quick-play path and the detail page", async () => {
    availability.l1 = "missing";
    const { addMusicFavorites } = await import("../src/lib/music/favorites");
    addMusicFavorites([
      favoriteSong("l1", "local", "本地收藏曲"),
      favoriteSong("n1", "netease", "在线收藏曲"),
    ]);
    const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
    const toast = vi.fn();
    render(createElement(LocalPlaylists, { combined: true, showToast: toast }));

    await screen.findByText("综合收藏");
    await waitFor(() => expect(verifyCalls.at(-1)).toEqual(["l1"]));
    fireEvent.click(screen.getByRole("button", { name: "播放综合收藏" }));
    const { player } = await import("../src/lib/player");
    await waitFor(() => expect(player.queue.map(song => song.id)).toEqual(["n1"]));
    expect(player.queue.some(song => song.id === "l1")).toBe(false);
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringContaining("开始播放「综合收藏」（1 首）")));
    expect(verifyCalls.filter(call => call[0] === "l1").length).toBeGreaterThanOrEqual(2);

    // 从同一个抽屉列表进入详情：失效本地收藏同样是禁用状态。
    fireEvent.click(screen.getByText("综合收藏"));
    await screen.findByText("本地收藏曲");
    await waitFor(() => expect((screen.getByRole("button", { name: "立即播放 本地收藏曲" }) as HTMLButtonElement).disabled).toBe(true));

    availability.l1 = "available";
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect((screen.getByRole("button", { name: "立即播放 本地收藏曲" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("re-verifies on a fresh mount after restart and treats a removed library row as invalid", async () => {
    availability.l1 = "missing";
    const { addMusicFavorites, COMBINED_FAVORITES_ID } = await import("../src/lib/music/favorites");
    addMusicFavorites([
      favoriteSong("l1", "local", "本地收藏曲"),
      favoriteSong("n1", "netease", "在线收藏曲"),
    ]);
    const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
    const summary = { id: COMBINED_FAVORITES_ID, name: "综合收藏", track_count: 2, combined: true };
    const first = render(createElement(LocalPlaylists, { initialPlaylist: summary }));
    await screen.findByText("本地收藏曲");
    await waitFor(() => expect((screen.getByRole("button", { name: "立即播放 本地收藏曲" }) as HTMLButtonElement).disabled).toBe(true));
    expect(verifyCalls.at(-1)).toEqual(["l1"]);
    first.unmount();

    // 模拟重启后的新实例：不需要焦点事件，挂载即重新核验本地文件。
    const before = verifyCalls.length;
    render(createElement(LocalPlaylists, { initialPlaylist: summary }));
    await screen.findByText("本地收藏曲");
    await waitFor(() => expect(verifyCalls.length).toBeGreaterThan(before));
    expect(verifyCalls.at(-1)).toEqual(["l1"]);
    await waitFor(() => expect((screen.getByRole("button", { name: "立即播放 本地收藏曲" }) as HTMLButtonElement).disabled).toBe(true));

    // 曲库中该条目被移除（library_list 不再返回该 id）：即使文件状态回到 available 也仍判失效。
    availability.l1 = "available";
    hidden.add("l1");
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(verifyCalls.at(-1)).toEqual(["l1"]));
    expect((screen.getByRole("button", { name: "立即播放 本地收藏曲" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTitle("本地文件已失效，请重新导入或关联")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "更多歌曲操作 本地收藏曲" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "重新关联本地歌曲" }));
    const search = await screen.findByLabelText("搜索替换歌曲");
    fireEvent.change(search, { target: { value: "候选" } });
    fireEvent.click(await screen.findByRole("button", { name: /候选可用曲/ }));
    await waitFor(() => expect((screen.getByRole("button", { name: "立即播放 候选可用曲" }) as HTMLButtonElement).disabled).toBe(false));
  });
});

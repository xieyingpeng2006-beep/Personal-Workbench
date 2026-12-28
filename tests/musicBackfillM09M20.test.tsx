import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { Song } from "../src/lib/player";
import { COMBINED_FAVORITES_ID, addMusicFavorites } from "../src/lib/music/favorites";
import type { LocalPlaylist, PlaylistItem } from "../src/lib/music/playlists";
import type { LibraryTrack } from "../src/lib/music/library";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 180; readyState = 1; paused = true; ended = false; error: { code: number } | null = null;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; this.ended = false; this.error = null; }
  play = vi.fn(async () => { this.paused = false; this.dispatchEvent(new Event("play")); });
  pause() { this.paused = true; this.dispatchEvent(new Event("pause")); }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const makeSong = (id: string, source: Song["source"], name = id): Song => ({
  id,
  source,
  name,
  artist: "示例歌手",
  album: "示例专辑",
  pic: "",
  durationMs: 180_000,
  ...(source === "local" ? { localUrl: `blob:${id}` } : {}),
});

const libTrack = (id: string, title: string, availability: LibraryTrack["availability"] = "available"): LibraryTrack => ({
  id,
  canonical_path: `D:\\Music\\${title}.flac`,
  title,
  artists: ["示例歌手"],
  album: "示例专辑",
  duration_ms: 180_000,
  availability,
  cover_key: null,
  cover_edited: false,
  lyric_path: null,
  added_at: 100,
});

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal("Audio", AudioStub);
  localStorage.clear();
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "library_list") return { roots: [], tracks: [] };
    if (command === "playlist_list" || command === "playlist_items") return [];
    if (command === "music_play_url") return "blob:remote";
    return null;
  });
});

afterEach(async () => {
  cleanup();
  (await import("../src/lib/player")).player.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("M09 & M10 PlaylistSongPicker / OnlinePlaylistPage partial & platform switching", () => {
  it("shows exact partial counts and requires confirmation when platform returns incomplete tracks", async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "library_list") return { roots: [], tracks: [] };
      if (command === "kugou_my_playlists") {
        return [{ id: "kg-40", name: "酷狗大歌单", trackCount: 40, source: "kugou" }];
      }
      if (command === "kugou_get_playlist_detail") {
        return {
          id: "kg-40",
          name: "酷狗大歌单",
          trackCount: 40,
          complete: false,
          notice: "接口仅公开前 1 首",
          songs: [{ id: "kg-1", source: "kugou", name: "唯一返回曲", artist: "歌手", album: "", pic: "", durationMs: 120_000 }],
        };
      }
      return [];
    });

    const { PlaylistSongPicker } = await import("../src/components/music/PlaylistSongPicker");
    render(<PlaylistSongPicker id="pl-1" combined onClose={() => {}} onAdded={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: /酷狗音乐/ }));
    await screen.findByText("酷狗大歌单");
    fireEvent.click(screen.getByRole("button", { name: "整单勾选" }));

    const status = await screen.findByText(/平台仅返回部分歌曲/);
    expect(status.textContent).toContain("已读取 1/40 首");
    expect(status.textContent).toContain("可新增 1");
    expect(status.textContent).toContain("接口仅公开前 1 首");
    // 未经确认不得静默勾选。
    expect(screen.getByText("已选 0 首")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "仅勾选已读取的 1 首新歌曲" }));
    expect(screen.getByText("已选 1 首")).toBeTruthy();

    // 钻取进入不完整歌单详情时，顶部全选框也应标明仅选已读取数量。
    fireEvent.click(screen.getByRole("button", { name: /酷狗大歌单/ }));
    await screen.findByText("仅选已读取（1/40）");
  });

  it("releases pickingWholeId on platform switch and drops late responses from the previous platform", async () => {
    const slowKugou = deferred<{
      id: string; name: string; trackCount: number; complete: boolean; songs: Song[];
    }>();
    const qqDetailCalls: string[] = [];

    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "library_list") return { roots: [], tracks: [] };
      if (command === "kugou_my_playlists") {
        return [{ id: "kg-slow", name: "慢速酷狗单", trackCount: 2, source: "kugou" }];
      }
      if (command === "kugou_get_playlist_detail") return slowKugou.promise;
      if (command === "qqmusic_my_playlists") {
        return [{ id: "qq-fast", name: "QQ快歌单", trackCount: 1, source: "qqmusic" }];
      }
      if (command === "qqmusic_get_playlist_detail") {
        qqDetailCalls.push(String((args as { pid?: string })?.pid ?? ""));
        return {
          id: "qq-fast",
          name: "QQ快歌单",
          trackCount: 1,
          complete: true,
          songs: [{ id: "qq-1", source: "qqmusic", name: "QQ测试曲", artist: "歌手", album: "", pic: "", durationMs: 120_000 }],
        };
      }
      return [];
    });

    const { PlaylistSongPicker } = await import("../src/components/music/PlaylistSongPicker");
    render(<PlaylistSongPicker id="pl-1" combined onClose={() => {}} onAdded={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: /酷狗音乐/ }));
    await screen.findByText("慢速酷狗单");
    fireEvent.click(screen.getByRole("button", { name: "整单勾选" }));
    expect(screen.getByRole("button", { name: "读取中…" })).toBeTruthy();

    // 慢速读取期间切到 QQ 音乐：必须立即释放锁并允许点击 QQ 的整单勾选。
    fireEvent.click(screen.getByRole("button", { name: /QQ音乐/ }));
    await screen.findByText("QQ快歌单");
    const qqWholeBtn = screen.getByRole("button", { name: "整单勾选" }) as HTMLButtonElement;
    expect(qqWholeBtn.disabled).toBe(false);
    fireEvent.click(qqWholeBtn);

    await waitFor(() => expect(qqDetailCalls).toEqual(["qq-fast"]));
    await screen.findByText("已选 1 首");

    // 迟到的酷狗响应绝不回填或覆盖当前选中与提示。
    await act(async () => {
      slowKugou.resolve({
        id: "kg-slow",
        name: "慢速酷狗单",
        trackCount: 2,
        complete: true,
        songs: [
          makeSong("kg-late-1", "kugou", "迟到曲1"),
          makeSong("kg-late-2", "kugou", "迟到曲2"),
        ],
      });
    });
    expect(screen.getByText("已选 1 首")).toBeTruthy();
    expect(screen.queryByText(/慢速酷狗单/)).toBeNull();
  });

  it("OnlinePlaylistPage blocks whole-list actions on incomplete details until explicitly confirmed", async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "kugou_get_playlist_detail") {
        return {
          id: "kg-p",
          name: "不完整公开单",
          creator: "作者",
          trackCount: 40,
          complete: false,
          songs: [makeSong("kg-1", "kugou", "曲一")],
        };
      }
      return null;
    });

    const { OnlinePlaylistPage } = await import("../src/components/music/OnlinePlaylistPage");
    render(
      <OnlinePlaylistPage
        playlist={{ id: "kg-p", name: "不完整公开单", trackCount: 40, source: "kugou" }}
        active
        onBack={() => {}}
      />,
    );

    await screen.findByText(/平台仅返回部分歌曲，已读取 1\/40 首/);
    expect((screen.getByRole("button", { name: /播放全部/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /加入现有歌单/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /存为新综合歌单/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /批量操作/ }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "仅操作已读取的 1 首" }));
    const batchBtn = screen.getByRole("button", { name: /批量操作/ }) as HTMLButtonElement;
    expect(batchBtn.disabled).toBe(false);
    fireEvent.click(batchBtn);
    expect(screen.getByText("仅选已读取的 1/40 首")).toBeTruthy();
  });
});

describe("M11, M12, M14, M02, M15, M19 LocalPlaylists workflows", () => {
  it("disables play/queue batch buttons for invalid-only selection, shows skipped count, and disables reorder while filtering", async () => {
    const playlist: LocalPlaylist = { id: "pl-1", name: "测试歌单", track_count: 3, combined: true };
    const rows: PlaylistItem[] = [
      { id: "r1", song: makeSong("bad-1", "local", "失效歌曲"), valid: false, reason: "文件缺失", added_at: 100 },
      { id: "r2", song: makeSong("ok-1", "local", "有效歌A"), valid: true, reason: null, added_at: 300 },
      { id: "r3", song: makeSong("ok-2", "netease", "有效歌B"), valid: true, reason: null, added_at: 200 },
    ];
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "playlist_list") return [playlist];
      if (command === "playlist_items") return rows;
      return null;
    });

    const toasts: string[] = [];
    const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
    render(<LocalPlaylists initialPlaylist={playlist} combined showToast={msg => toasts.push(msg)} />);

    await screen.findByText("失效歌曲");

    // 单曲更多菜单加入当前队列应给出新增/重复反馈（M02）
    fireEvent.click(screen.getByRole("button", { name: "更多歌曲操作 有效歌A" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "加入播放队列" }));
    expect(toasts.at(-1)).toContain("当前队列新增 1 首");
    fireEvent.click(screen.getByRole("button", { name: "更多歌曲操作 有效歌A" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "加入播放队列" }));
    expect(toasts.at(-1)).toContain("当前队列已有此曲");

    // 仅选失效曲：播放/插播/加入队列/加到歌单禁用，批量移出可用（M11）
    fireEvent.click(screen.getByRole("button", { name: /批量操作/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 失效歌曲" }));
    expect((screen.getByRole("button", { name: "播放所选" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "一次性插播" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "加入队列" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "加到歌单" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "批量移出" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText(/跳过失效 1 首/)).toBeTruthy();

    // 混选有效曲后四项启用，仍提示跳过失效 1 首
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 有效歌A" }));
    expect((screen.getByRole("button", { name: "播放所选" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText(/跳过失效 1 首/)).toBeTruthy();

    // 退出批量输入筛选词后再进批量：上下移/置顶/置底统一禁用并显示提示（M14）
    fireEvent.click(screen.getByRole("button", { name: /退出批量/ }));
    fireEvent.change(screen.getByRole("searchbox", { name: "筛选歌单内歌曲" }), { target: { value: "有效" } });
    fireEvent.click(screen.getByRole("button", { name: /批量操作/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 有效歌B" }));
    expect((screen.getByRole("button", { name: "批量上移" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "批量下移" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("清除筛选后可调整顺序")).toBeTruthy();
  });

  it("aligns detail sort order with card quick-play order (M12)", async () => {
    const playlist: LocalPlaylist = { id: "pl-sort", name: "排序验证单", track_count: 3, combined: true };
    const rows: PlaylistItem[] = [
      { id: "r1", song: makeSong("s1", "local", "歌曲一"), valid: true, reason: null, added_at: 100 },
      { id: "r2", song: makeSong("s2", "local", "歌曲二"), valid: true, reason: null, added_at: 300 },
      { id: "r3", song: makeSong("s3", "local", "歌曲三"), valid: true, reason: null, added_at: 200 },
    ];
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "playlist_list") return [playlist];
      if (command === "playlist_items") return rows;
      return null;
    });

    const { player } = await import("../src/lib/player");
    const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
    render(<LocalPlaylists initialPlaylist={playlist} combined />);
    await screen.findByText("歌曲一");

    fireEvent.click(screen.getByRole("button", { name: "歌单排序方式" }));
    fireEvent.click(screen.getByRole("radio", { name: /按添加时间（新→旧）/ }));

    fireEvent.click(screen.getByRole("button", { name: /返回我的歌单/ }));
    const quickPlay = await screen.findByRole("button", { name: "快捷播放歌单 排序验证单" });
    fireEvent.click(quickPlay);

    await waitFor(() => expect(player.queue.map(s => s.id)).toEqual(["s2", "s3", "s1"]));
  });

  it("verifies local favorites and offers relinking even when opened directly via initialPlaylist without combined prop (M15)", async () => {
    addMusicFavorites([
      makeSong("removed-id", "local", "已移除旧曲"),
      makeSong("online-1", "netease", "在线收藏曲"),
    ]);
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "library_list") {
        return { roots: [], tracks: [libTrack("new-id", "重新导入的曲目")] };
      }
      if (command === "playlist_list") return [];
      return null;
    });

    const favSummary: LocalPlaylist = { id: COMBINED_FAVORITES_ID, name: "综合收藏", track_count: 2, combined: true };
    const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
    // 复现 MusicPlayer.tsx 主区调用方式：只传 initialPlaylist，不传 combined。
    render(<LocalPlaylists initialPlaylist={favSummary} />);

    await screen.findByText("已移除旧曲");
    await waitFor(() => {
      expect((screen.getByRole("button", { name: "立即播放 已移除旧曲" }) as HTMLButtonElement).disabled).toBe(true);
    });

    fireEvent.click(screen.getByRole("button", { name: "更多歌曲操作 已移除旧曲" }));
    const relinkItem = await screen.findByRole("menuitem", { name: "重新关联本地歌曲" });
    fireEvent.click(relinkItem);

    const searchInput = await screen.findByLabelText("搜索替换歌曲");
    fireEvent.change(searchInput, { target: { value: "重新导入" } });
    fireEvent.click(await screen.findByRole("button", { name: /重新导入的曲目/ }));

    await waitFor(() => {
      expect((screen.getByRole("button", { name: "立即播放 重新导入的曲目" }) as HTMLButtonElement).disabled).toBe(false);
    });
  });

  it("previews invalid counts and invokes playlist_upgrade for local playlists (M19)", async () => {
    const playlist: LocalPlaylist = { id: "pl-up", name: "待升级本地单", track_count: 2, combined: false };
    const rows: PlaylistItem[] = [
      { id: "r1", song: makeSong("l1", "local", "本地曲"), valid: true, reason: null, added_at: 100 },
      { id: "r2", song: makeSong("l2", "local", "失效曲"), valid: false, reason: "文件缺失", added_at: 50 },
    ];
    const upgraded: string[] = [];
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "playlist_list") return [playlist];
      if (command === "playlist_items") return rows;
      if (command === "playlist_upgrade") { upgraded.push(String((args as { id?: string })?.id)); return null; }
      return null;
    });

    const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
    render(<LocalPlaylists initialPlaylist={playlist} />);
    await screen.findByText("本地曲");

    fireEvent.click(screen.getByText("歌单设置"));
    fireEvent.click(screen.getByRole("button", { name: "升级为综合歌单" }));
    expect(await screen.findByText(/共 2 首，其中 1 首失效/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "确认升级" }));
    await waitFor(() => expect(upgraded).toEqual(["pl-up"]));
  });
});

describe("M18 & M20 Library tag reread and Fullscreen view switch", () => {
  it("shows audio specs in track detail and supports batch tag reread with preserve-edits toggle (M18)", async () => {
    const track = libTrack("t-1", "手动改名曲");
    const calls: Array<{ apply: boolean; keepEdits: boolean }> = [];
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "library_list") return { roots: [], tracks: [track] };
      if (command === "library_read_tags") {
        const payload = args as { apply: boolean; keepEdits: boolean };
        calls.push({ apply: payload.apply, keepEdits: payload.keepEdits });
        return {
          track,
          format: "FLAC",
          bytes: 2 * 1024 * 1024,
          sample_rate: 48000,
          bit_depth: 24,
          bitrate: 960,
          channels: 2,
          embedded: true,
          sidecar: false,
          manual: payload.keepEdits,
        };
      }
      return null;
    });

    const { LocalLibrary } = await import("../src/components/music/LocalLibrary");
    render(<LocalLibrary active />);
    await screen.findByText("手动改名曲");

    fireEvent.click(screen.getByRole("button", { name: "编辑歌曲信息手动改名曲" }));
    await screen.findByText(/FLAC · 2\.00 MiB · 48000 Hz · 24 bit · 960 kbps · 2 声道/);
    expect(screen.getByText(/内嵌歌词（手动绑定优先）/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    fireEvent.click(screen.getByRole("button", { name: "批量操作" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 手动改名曲" }));
    fireEvent.click(screen.getByRole("button", { name: "重读标签和歌词" }));
    fireEvent.click(screen.getByRole("button", { name: "确认重读" }));

    await screen.findByText(/更新 1 首，发现歌词 1 首，保留手动标签 1 首，失败 0 首/);
    expect(calls.some(c => c.apply && c.keepEdits)).toBe(true);
  });

  it("switches fullscreen disc/lyrics/both views without recreating the singleton Audio (M20)", async () => {
    const { player } = await import("../src/lib/player");
    const audio = player.audio;
    await player.setQueue([makeSong("l1", "local", "全屏测试曲")], 0);

    const { MusicSong } = await import("../src/components/music/PlayerParts");
    const { container } = render(<MusicSong full visible />);

    const stage = container.querySelector(".mp-full")!;
    expect(stage.getAttribute("data-view")).toBe("both");

    fireEvent.click(screen.getByRole("button", { name: "唱片" }));
    expect(stage.getAttribute("data-view")).toBe("disc");
    expect(screen.getByRole("button", { name: "唱片" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "歌词" }));
    expect(stage.getAttribute("data-view")).toBe("lyrics");
    expect(screen.getByRole("button", { name: "歌词" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "双栏" }));
    expect(stage.getAttribute("data-view")).toBe("both");
    expect(player.audio).toBe(audio);
  });
});

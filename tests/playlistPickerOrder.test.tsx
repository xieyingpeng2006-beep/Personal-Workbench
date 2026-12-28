import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { LibraryTrack } from "../src/lib/music/library";
import type { Song } from "../src/lib/music/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 180; readyState = 1; paused = true; ended = false; error: { code: number } | null = null;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; this.ended = false; this.error = null; }
  play = vi.fn(async () => { this.paused = false; });
  pause() { this.paused = true; }
}

const libTrack = (id: string, title: string): LibraryTrack => ({
  id,
  canonical_path: `D:\\Music\\${title}.flac`,
  title,
  artists: ["歌手"],
  album: "专辑",
  duration_ms: 180_000,
  availability: "available",
  lyric_path: null,
});

const kgSong = (id: string, name: string): Song => ({
  id, source: "kugou", name, artist: "歌手", album: "专辑", pic: "", durationMs: 180_000,
});

const KUGOU_DETAIL: Song[] = [kgSong("kg-1", "甲"), kgSong("kg-2", "乙"), kgSong("kg-3", "丙")];

let tracks: LibraryTrack[];

/** `playlist_add` 实际提交的歌曲（保留调用顺序，便于断言来源/勾选顺序）。 */
function playlistAddSongs(): Array<{ id: string; source: string }> {
  const call = vi.mocked(invoke).mock.calls.find(([command]) => command === "playlist_add");
  if (!call) throw new Error("playlist_add 未被调用");
  const args = call[1] as { songs?: Array<{ id: string; source: string }> } | undefined;
  return args?.songs ?? [];
}

async function openKugouPlaylist(existingKeys?: ReadonlySet<string>) {
  const { PlaylistSongPicker } = await import("../src/components/music/PlaylistSongPicker");
  render(<PlaylistSongPicker id="p" combined existingKeys={existingKeys} onClose={() => {}} onAdded={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /酷狗音乐/ }));
  fireEvent.click(await screen.findByRole("button", { name: /酷狗测试歌单/ }));
  await screen.findByLabelText("甲 · 歌手");
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal("Audio", AudioStub);
  localStorage.clear();
  tracks = [libTrack("local-a", "甲"), libTrack("local-b", "乙"), libTrack("local-c", "丙")];
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "library_list") return { roots: [], tracks: [...tracks] };
    if (command === "kugou_my_playlists") return [{ id: "kg-p", name: "酷狗测试歌单", trackCount: 3, source: "kugou" }];
    if (command === "kugou_get_playlist_detail") {
      return { id: "kg-p", name: "酷狗测试歌单", creator: "作者", playCount: 0, trackCount: 3, complete: true, songs: KUGOU_DETAIL.map(song => ({ ...song })) };
    }
    if (command === "music_search") {
      const keyword = String((args as { keyword?: string } | undefined)?.keyword ?? "");
      return KUGOU_DETAIL.filter(song => song.name.includes(keyword)).map(song => ({ ...song }));
    }
    if (command === "playlist_add") return { id: "p", added: 3, duplicates: 0, skipped: 0, persisted: true };
    if (command === "playlist_list") return [{ id: "p", name: "现有歌单", track_count: 0 }];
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

describe("PlaylistSongPicker 按来源/勾选顺序提交", () => {
  it("本地曲库按 A→B 勾选后提交 [A,B]", async () => {
    const { PlaylistSongPicker } = await import("../src/components/music/PlaylistSongPicker");
    render(<PlaylistSongPicker id="p" onClose={() => {}} onAdded={() => {}} />);

    fireEvent.click(await screen.findByLabelText("甲 · 歌手"));
    fireEvent.click(screen.getByLabelText("乙 · 歌手"));
    expect(screen.getByText("已选 2 首")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "加入歌单" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("playlist_add", expect.objectContaining({
      id: "p",
      songs: [
        expect.objectContaining({ id: "local-a", source: "local" }),
        expect.objectContaining({ id: "local-b", source: "local" }),
      ],
    })));
    expect(playlistAddSongs().map(song => song.id)).toEqual(["local-a", "local-b"]);
  });

  it("酷狗歌单详情『全选本页』跳过已存在曲目并按来源顺序提交 [甲,丙]", async () => {
    await openKugouPlaylist(new Set(["kugou:kg-2"]));

    expect((screen.getByLabelText("乙 · 歌手") as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "全选本页（2）" }));
    expect(screen.getByText("已选 2 首")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "加入歌单" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("playlist_add", expect.objectContaining({
      songs: [
        expect.objectContaining({ id: "kg-1", source: "kugou" }),
        expect.objectContaining({ id: "kg-3", source: "kugou" }),
      ],
    })));
    expect(playlistAddSongs().map(song => song.id)).toEqual(["kg-1", "kg-3"]);
  });

  it("酷狗歌单详情手动乱序勾选 丙→甲 后按勾选顺序提交 [丙,甲]", async () => {
    await openKugouPlaylist();

    fireEvent.click(screen.getByLabelText("丙 · 歌手"));
    fireEvent.click(screen.getByLabelText("甲 · 歌手"));
    expect(screen.getByText("已选 2 首")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "加入歌单" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("playlist_add", expect.objectContaining({
      songs: [
        expect.objectContaining({ id: "kg-3", source: "kugou" }),
        expect.objectContaining({ id: "kg-1", source: "kugou" }),
      ],
    })));
    expect(playlistAddSongs().map(song => song.id)).toEqual(["kg-3", "kg-1"]);
  });

  it("『整单勾选』按来源顺序勾选并提交 [甲,乙,丙]", async () => {
    const { PlaylistSongPicker } = await import("../src/components/music/PlaylistSongPicker");
    render(<PlaylistSongPicker id="p" combined onClose={() => {}} onAdded={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /酷狗音乐/ }));
    await screen.findByText("酷狗测试歌单");
    fireEvent.click(screen.getByRole("button", { name: "整单勾选" }));
    await screen.findByText("已选 3 首");

    fireEvent.click(screen.getByRole("button", { name: "加入歌单" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("playlist_add", expect.objectContaining({
      songs: [
        expect.objectContaining({ id: "kg-1" }),
        expect.objectContaining({ id: "kg-2" }),
        expect.objectContaining({ id: "kg-3" }),
      ],
    })));
    expect(playlistAddSongs().map(song => song.id)).toEqual(["kg-1", "kg-2", "kg-3"]);
  });

  it("不完整歌单『仅勾选已读取』也按来源顺序提交 [甲,乙,丙]", async () => {
    const previous = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "kugou_get_playlist_detail") {
        return {
          id: "kg-p", name: "酷狗测试歌单", creator: "作者", playCount: null,
          trackCount: 5, complete: false, notice: "接口仅公开前 3 首",
          songs: KUGOU_DETAIL.map(song => ({ ...song })),
        };
      }
      return previous(command, args);
    });

    const { PlaylistSongPicker } = await import("../src/components/music/PlaylistSongPicker");
    render(<PlaylistSongPicker id="p" combined onClose={() => {}} onAdded={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /酷狗音乐/ }));
    await screen.findByText("酷狗测试歌单");
    fireEvent.click(screen.getByRole("button", { name: "整单勾选" }));
    await screen.findByText(/平台仅返回部分歌曲/);
    expect(screen.getByText("已选 0 首")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "仅勾选已读取的 3 首新歌曲" }));
    expect(screen.getByText("已选 3 首")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "加入歌单" }));
    await waitFor(() => expect(playlistAddSongs().map(song => song.id)).toEqual(["kg-1", "kg-2", "kg-3"]));
  });

  it("关键词搜索跨次搜索保留先选项在前，并按新增勾选顺序 append", async () => {
    const { PlaylistSongPicker } = await import("../src/components/music/PlaylistSongPicker");
    render(<PlaylistSongPicker id="p" combined onClose={() => {}} onAdded={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /酷狗音乐/ }));
    fireEvent.click(screen.getByRole("tab", { name: "关键词搜索" }));
    const input = screen.getByLabelText("搜索酷狗音乐");
    const searchAndPick = async (keyword: string, label: string) => {
      fireEvent.change(input, { target: { value: keyword } });
      fireEvent.click(screen.getByRole("button", { name: "搜索" }));
      fireEvent.click(await screen.findByLabelText(label));
    };

    await searchAndPick("丙", "丙 · 歌手");
    await searchAndPick("甲", "甲 · 歌手");
    await searchAndPick("乙", "乙 · 歌手");
    expect(screen.getByText("已选 3 首")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "加入歌单" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("playlist_add", expect.objectContaining({
      songs: [
        expect.objectContaining({ id: "kg-3", source: "kugou" }),
        expect.objectContaining({ id: "kg-1", source: "kugou" }),
        expect.objectContaining({ id: "kg-2", source: "kugou" }),
      ],
    })));
    expect(playlistAddSongs().map(song => song.id)).toEqual(["kg-3", "kg-1", "kg-2"]);
  });
});

describe("其他加入歌单入口沿用展示顺序", () => {
  it("在线歌单页『加入现有歌单』『存为新综合歌单』『批量添加到歌单』按展示顺序提交", async () => {
    const { OnlinePlaylistPage } = await import("../src/components/music/OnlinePlaylistPage");
    const playlist = { id: "kg-p", name: "酷狗测试歌单", trackCount: 3, source: "kugou" as const };
    render(<OnlinePlaylistPage playlist={playlist} active onBack={() => {}} showToast={() => {}} />);

    const addExisting = screen.getByRole("button", { name: /加入现有歌单/ }) as HTMLButtonElement;
    await waitFor(() => expect(addExisting.disabled).toBe(false));

    // 1) 加入现有歌单
    fireEvent.click(addExisting);
    const dialog = await screen.findByRole("dialog", { name: "添加到歌单" });
    fireEvent.click(await within(dialog).findByRole("button", { name: /现有歌单/ }));
    await waitFor(() => expect(playlistAddSongs().map(song => song.id)).toEqual(["kg-1", "kg-2", "kg-3"]));
    expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === "playlist_add")).toHaveLength(1);

    // 2) 存为新综合歌单
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "添加到歌单" })).toBeNull());
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /存为新综合歌单/ })); });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("playlist_add", expect.objectContaining({
      id: null, name: "酷狗测试歌单", combined: true,
      songs: [
        expect.objectContaining({ id: "kg-1", source: "kugou" }),
        expect.objectContaining({ id: "kg-2", source: "kugou" }),
        expect.objectContaining({ id: "kg-3", source: "kugou" }),
      ],
    })));

    // 3) 批量操作：勾选顺序 丙→甲，但提交仍按展示顺序 [甲,丙]。
    fireEvent.click(screen.getByRole("button", { name: /批量操作/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "选择 丙" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 甲" }));
    fireEvent.click(screen.getByRole("button", { name: "添加到歌单" }));
    const batchDialog = await screen.findByRole("dialog", { name: "添加到歌单" });
    fireEvent.click(await within(batchDialog).findByRole("button", { name: /现有歌单/ }));
    await waitFor(() => expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === "playlist_add")).toHaveLength(3));
    const lastAdd = vi.mocked(invoke).mock.calls.filter(([command]) => command === "playlist_add").at(-1)!;
    expect((lastAdd[1] as { songs?: Array<{ id: string }> }).songs?.map(song => song.id)).toEqual(["kg-1", "kg-3"]);
  });
});

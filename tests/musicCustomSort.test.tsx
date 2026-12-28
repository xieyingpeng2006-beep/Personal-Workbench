import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { LibraryTrack } from "../src/lib/music/library";
import type { LocalPlaylist, PlaylistItem } from "../src/lib/music/playlists";
import type { Song } from "../src/lib/music/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../src/lib/db", () => ({ isDbReady: () => true }));
// 每个用例都会 resetModules 后重新加载整组音乐组件；给较慢的并发 CI 留出余量。
vi.setConfig({ testTimeout: 20000 });

class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 10; paused = true; ended = false; error = null;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; this.ended = false; }
  play = vi.fn(async () => { this.paused = false; this.dispatchEvent(new Event("play")); });
  pause() { this.paused = true; this.dispatchEvent(new Event("pause")); }
}

const neteaseSong: Song = { id: "n1", name: "晴天", artist: "周杰伦", album: "叶惠美", pic: "", durationMs: 269000, source: "netease" };
const kugouSong: Song = { id: "k1", name: "光年之外", artist: "邓紫棋", album: "光年之外", pic: "", durationMs: 235000, source: "kugou" };
const qqSong: Song = { id: "q1", name: "夜曲", artist: "周杰伦", album: "十一月的萧邦", pic: "", durationMs: 226000, source: "qqmusic" };
const localSong: Song = { id: "l1", name: "稻香", artist: "周杰伦", album: "魔杰座", pic: "", durationMs: 223000, source: "local" };

const initialRows = (): PlaylistItem[] => [
  { id: "i1", song: neteaseSong, valid: true, reason: null, added_at: 100 },
  { id: "i2", song: kugouSong, valid: true, reason: null, added_at: 300 },
  { id: "i3", song: qqSong, valid: true, reason: null, added_at: 200 },
  { id: "i4", song: localSong, valid: true, reason: null, added_at: 400 },
];

const libTrack = (id: string, title: string, artist: string, addedAt: number, durationMs = 200000): LibraryTrack => ({
  id, canonical_path: `C:\\音乐\\${title}.wav`, title, artists: [artist], album: null,
  duration_ms: durationMs, availability: "available", lyric_path: null, added_at: addedAt,
});

const initialTracks = (): LibraryTrack[] => [
  libTrack("lib-1", "晴天", "周杰伦", 100, 269000),
  libTrack("lib-2", "光年之外", "邓紫棋", 300, 235000),
  libTrack("lib-3", "夜曲", "周杰伦", 200, 226000),
  libTrack("lib-4", "稻香", "周杰伦", 400, 223000),
];

interface World {
  playlists: LocalPlaylist[];
  rows: PlaylistItem[];
  tracks: LibraryTrack[];
  reorders: Array<{ id: string; orderedIds: string[] }>;
  moves: Array<{ id: string; itemIds: string[]; up: boolean }>;
  failReorder: boolean;
}

let world: World;
let frames: Map<number, FrameRequestCallback>;
let frameSerial = 0;

function installPointerSupport() {
  frames = new Map();
  frameSerial = 0;
  class PointerEventStub extends MouseEvent {
    pointerId: number;
    pointerType = "mouse";
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = typeof init.pointerId === "number" ? init.pointerId : 1;
    }
  }
  vi.stubGlobal("PointerEvent", PointerEventStub);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++frameSerial, callback);
    return frameSerial;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  const fallback = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const row = this.closest<HTMLElement>("[data-reorder-index]");
    if (!row) return fallback.call(this);
    const index = Number(row.dataset.reorderIndex ?? "0");
    const top = 100 + index * 60;
    return { x: 0, y: top, top, left: 0, right: 420, bottom: top + 60, width: 420, height: 60, toJSON: () => ({}) } as DOMRect;
  });
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  localStorage.clear();
  vi.stubGlobal("Audio", AudioStub);
  vi.mocked(listen).mockResolvedValue(vi.fn());
  world = {
    playlists: [{ id: "p", name: "通勤歌单", track_count: 4 }],
    rows: initialRows(),
    tracks: initialTracks(),
    reorders: [],
    moves: [],
    failReorder: false,
  };
  vi.mocked(invoke).mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    switch (command) {
      case "playlist_list":
        return world.playlists.map(p => ({ ...p }));
      case "playlist_items":
        return world.rows.map(r => ({ ...r }));
      case "playlist_reorder": {
        const orderedIds = (args?.orderedIds ?? []) as string[];
        world.reorders.push({ id: String(args?.id), orderedIds });
        if (world.failReorder) throw Error("disk full");
        const byId = new Map(world.rows.map(r => [r.id, r]));
        const next = orderedIds.map(id => byId.get(id)).filter((r): r is PlaylistItem => !!r);
        if (next.length === world.rows.length) world.rows = next;
        return null;
      }
      case "playlist_move": {
        world.moves.push({ id: String(args?.id), itemIds: (args?.itemIds ?? []) as string[], up: Boolean(args?.up) });
        return null;
      }
      case "library_list":
        return { roots: [], tracks: world.tracks.map(t => ({ ...t })) };
      default:
        return undefined;
    }
  });
  installPointerSupport();
});

afterEach(async () => {
  cleanup();
  (await import("../src/lib/player")).player.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/* ---------------- helpers ---------------- */

function dragRow(target: Element, toIndex: number, fromIndex?: number) {
  const startY = fromIndex === undefined ? 130 : 130 + fromIndex * 60;
  const endY = 130 + toIndex * 60;
  fireEvent.pointerDown(target, { button: 0, clientX: 48, clientY: startY });
  act(() => {
    fireEvent.pointerMove(window, { clientX: 48, clientY: endY });
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach(run => run(16));
  });
  fireEvent.pointerUp(window, { clientX: 48, clientY: endY });
}

/** 只按下并移动到目标行（不松手），用于检查拖动中的整组高亮与落点高亮。 */
function beginDrag(target: Element, fromIndex: number, toIndex: number) {
  fireEvent.pointerDown(target, { button: 0, clientX: 48, clientY: 130 + fromIndex * 60 });
  act(() => {
    fireEvent.pointerMove(window, { clientX: 48, clientY: 130 + toIndex * 60 });
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach(run => run(16));
  });
}

function finishDrag(toIndex: number) {
  fireEvent.pointerUp(window, { clientX: 48, clientY: 130 + toIndex * 60 });
}

function playlistRows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(".online-song-list tbody tr")];
}

function playlistTitles(): string[] {
  return playlistRows().map(row => row.querySelector(".online-song-title strong")?.textContent?.trim() ?? "");
}

function libraryTitles(): string[] {
  return [...document.querySelectorAll<HTMLElement>(".mp-library-track")]
    .map(row => row.querySelector(".mp-library-title > span:last-child")?.textContent?.trim() ?? "");
}

function pickRadio(dialog: HTMLElement, label: string): HTMLElement {
  const option = within(dialog).getAllByRole("radio").find(node => node.textContent?.includes(label));
  expect(option, `sort option ${label}`).toBeTruthy();
  return option as HTMLElement;
}

async function renderPlaylists(initialPlaylist?: LocalPlaylist) {
  const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
  return render(<LocalPlaylists initialPlaylist={initialPlaylist} />);
}

async function openLocalPlaylist() {
  const view = await renderPlaylists({ id: "p", name: "通勤歌单", track_count: 4 });
  await screen.findByRole("heading", { name: "通勤歌单" });
  await screen.findByRole("button", { name: "播放 晴天" });
  return view;
}

async function renderPlaylistPage(overrides: Record<string, unknown> = {}) {
  const { LocalPlaylistPage } = await import("../src/components/music/LocalPlaylistPage");
  const onPlay = vi.fn();
  const onReorder = vi.fn();
  const props: Record<string, unknown> = {
    playlist: { id: "p", name: "通勤歌单", track_count: 4, combined: true },
    items: initialRows(),
    loading: false,
    busy: false,
    error: "",
    notice: "",
    sort: "saved",
    sortMode: "default",
    actions: <button type="button">重命名</button>,
    onBack: vi.fn(),
    onAdd: vi.fn(),
    onPlay,
    onOneShot: vi.fn(),
    onRemove: vi.fn(),
    onSort: vi.fn(),
    onSortModeChange: vi.fn(),
    onMoveDirection: vi.fn(),
    onReorder,
    onSavedOrder: vi.fn(),
    batch: false,
    onToggleBatch: vi.fn(),
    onEnterManualEdit: vi.fn(),
    checked: new Set<string>(),
    onCheck: vi.fn(),
    onRemoveBatch: vi.fn(),
    ...overrides,
  };
  const view = render(<LocalPlaylistPage {...(props as any)} />);
  return { ...view, props, onPlay, onReorder };
}

async function renderLibrary() {
  const { LocalLibrary } = await import("../src/components/music/LocalLibrary");
  return render(<LocalLibrary active />);
}

/* ---------------- local playlist ---------------- */

it("local playlist pointer drag calls playlist_reorder, reads back the saved order, and never plays", async () => {
  const { player } = await import("../src/lib/player");
  const play = vi.spyOn(player, "playPlaylist").mockResolvedValue();
  await openLocalPlaylist();
  expect(playlistTitles()).toEqual(["晴天", "光年之外", "夜曲", "稻香"]);

  const custom = screen.getByRole("button", { name: /自定义排序/ });
  expect(custom.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(custom);
  expect(screen.getByRole("group", { name: "歌单批量操作" })).toBeTruthy();
  expect(screen.getByRole("button", { name: /自定义排序/ }).getAttribute("aria-pressed")).toBe("true");
  const rows = playlistRows();
  expect(rows.map(row => row.dataset.reorderIndex)).toEqual(["0", "1", "2", "3"]);
  expect(rows.every(row => row.getAttribute("draggable") === null)).toBe(true);

  // 批量模式里显式的拖拽手柄也能发起指针拖动。
  const handle = rows[0].querySelector<HTMLElement>(".mp-batch-drag-handle");
  expect(handle).toBeTruthy();
  await act(async () => { dragRow(handle!, 2, 0); });

  await vi.waitFor(() => expect(world.reorders).toEqual([{ id: "p", orderedIds: ["i2", "i3", "i1", "i4"] }]));
  await vi.waitFor(() => expect(playlistTitles()).toEqual(["光年之外", "夜曲", "晴天", "稻香"]));
  // 落盘后必须回读 playlist_items（初始 1 次 + 拖动回读 1 次）。
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "playlist_items")).toHaveLength(2);
  expect(play).not.toHaveBeenCalled();
  expect(document.documentElement.classList.contains("mp-pointer-reordering")).toBe(false);
  expect(frames.size).toBe(0);
});

it("自定义排序 clears an active filter before enabling pointer drag", async () => {
  await openLocalPlaylist();
  fireEvent.change(screen.getByLabelText("筛选歌单内歌曲"), { target: { value: "夜曲" } });
  expect(playlistTitles()).toEqual(["夜曲"]);

  fireEvent.click(screen.getByRole("button", { name: /自定义排序/ }));
  // 批量工具栏替换了筛选栏，筛选词被清空，全部行重新出现并可拖动。
  expect(screen.queryByLabelText("筛选歌单内歌曲")).toBeNull();
  expect(screen.getByRole("group", { name: "歌单批量操作" })).toBeTruthy();
  expect(playlistTitles()).toEqual(["晴天", "光年之外", "夜曲", "稻香"]);

  const rows = playlistRows();
  await act(async () => { dragRow(rows[3], 0, 3); });
  await vi.waitFor(() => expect(world.reorders).toEqual([{ id: "p", orderedIds: ["i4", "i1", "i2", "i3"] }]));
  await vi.waitFor(() => expect(playlistTitles()).toEqual(["稻香", "晴天", "光年之外", "夜曲"]));
});

it("playlist sort popover applies all modes, saves the choice, and keeps manual/custom state in sync", async () => {
  localStorage.setItem("wb_music_play_counts_v1", JSON.stringify({ "netease:n1": 1, "kugou:k1": 5, "qqmusic:q1": 3, "local:l1": 4 }));
  await openLocalPlaylist();

  const cases: Array<[string, string, string[]]> = [
    ["按添加时间（新→旧）", "added-desc", ["稻香", "光年之外", "夜曲", "晴天"]],
    ["按添加时间（旧→新）", "added-asc", ["晴天", "夜曲", "光年之外", "稻香"]],
    ["按歌名（A→Z）", "title-asc", ["稻香", "光年之外", "晴天", "夜曲"]],
    ["按歌手（A→Z）", "artist-asc", ["光年之外", "稻香", "晴天", "夜曲"]],
    ["按播放次数（高→低）", "most-played", ["光年之外", "稻香", "夜曲", "晴天"]],
    ["按播放次数（低→高）", "least-played", ["晴天", "夜曲", "稻香", "光年之外"]],
    ["手动排序", "default", ["晴天", "光年之外", "夜曲", "稻香"]],
  ];

  for (const [label, mode, expected] of cases) {
    fireEvent.click(screen.getByRole("button", { name: "歌单排序方式" }));
    const dialog = screen.getByRole("dialog", { name: "歌单排序方式" });
    fireEvent.click(pickRadio(dialog, label));
    expect(playlistTitles()).toEqual(expected);
    expect(localStorage.getItem("wb_music_sort_mode_v1:playlist:p")).toBe(mode);
    expect(screen.getByRole("button", { name: /自定义排序/ }).getAttribute("aria-pressed")).toBe(mode === "default" ? "true" : "false");
    // 非手动序下拖拽必须被禁用：不会调用 playlist_reorder，也不会留下拖动状态。
    if (mode === "title-asc") {
      const rows = playlistRows();
      await act(async () => { dragRow(rows[0], 2, 0); });
      expect(world.reorders).toHaveLength(0);
      expect(document.documentElement.classList.contains("mp-pointer-reordering")).toBe(false);
    }
  }

  // 表头「歌曲」排序与 sortMode / 存储保持同步（含从其它模式切回按歌名）。
  fireEvent.click(screen.getByRole("button", { name: "按歌单歌曲标题排序" }));
  expect(localStorage.getItem("wb_music_sort_mode_v1:playlist:p")).toBe("title-asc");
  expect(playlistTitles()).toEqual(["稻香", "光年之外", "晴天", "夜曲"]);
  expect(screen.getByRole("columnheader", { name: /歌曲/ }).getAttribute("aria-sort")).toBe("ascending");
  fireEvent.click(screen.getByRole("button", { name: "按歌单歌曲标题排序" }));
  expect(localStorage.getItem("wb_music_sort_mode_v1:playlist:p")).toBe("title-desc");
  expect(playlistTitles()).toEqual(["夜曲", "晴天", "光年之外", "稻香"]);
  fireEvent.click(screen.getByRole("button", { name: "按歌单歌曲标题排序" }));
  expect(localStorage.getItem("wb_music_sort_mode_v1:playlist:p")).toBe("default");
  expect(playlistTitles()).toEqual(["晴天", "光年之外", "夜曲", "稻香"]);
});

it("综合收藏 supports pointer reorder and keeps all four platform labels in the source column", async () => {
  localStorage.setItem("wb_music_favorites_v1", JSON.stringify([
    { key: "netease:n1", addedAt: 100, song: neteaseSong },
    { key: "kugou:k1", addedAt: 200, song: kugouSong },
    { key: "qqmusic:q1", addedAt: 300, song: qqSong },
    { key: "local:l1", addedAt: 400, song: localSong },
  ]));
  await renderPlaylists({ id: "__combined_favorites__", name: "综合收藏", track_count: 4, combined: true });
  await screen.findByRole("heading", { name: "综合收藏" });
  await screen.findByRole("button", { name: "播放 晴天" });
  expect(playlistTitles()).toEqual(["晴天", "光年之外", "夜曲", "稻香"]);

  const cells = [...document.querySelectorAll<HTMLTableCellElement>(".online-song-list tbody td.online-source-cell")];
  expect(cells).toHaveLength(4);
  expect(cells.map(cell => cell.querySelector(".music-source-tag")?.textContent)).toEqual(["网易云音乐", "酷狗音乐", "QQ音乐", "本地"]);
  expect(cells.every(cell => cell.classList.contains("online-source-cell"))).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: /自定义排序/ }));
  const rows = playlistRows();
  await act(async () => { dragRow(rows[0], 2, 0); });
  await vi.waitFor(() => expect(playlistTitles()).toEqual(["光年之外", "夜曲", "晴天", "稻香"]));
  const stored = JSON.parse(localStorage.getItem("wb_music_favorites_v1") ?? "[]") as Array<{ key: string }>;
  expect(stored.map(entry => entry.key)).toEqual(["kugou:k1", "qqmusic:q1", "netease:n1", "local:l1"]);
  expect(world.reorders).toHaveLength(0);
  expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "playlist_reorder")).toBe(false);
});

it("source-column CSS widens the source cell and disables the ellipsis that appended dots to platform tags", () => {
  const css = readFileSync(resolve(process.cwd(), "src", "styles", "localPlaylist.css"), "utf8");
  expect(css).toMatch(/\.combined-playlist-page \.online-song-list th:nth-child\(4\)\s*\{\s*width:116px;/);
  const rule = css.match(/\.local-playlist-page \.online-song-list td\.online-source-cell\s*\{([^}]*)\}/)?.[1] ?? "";
  expect(rule).toMatch(/overflow\s*:\s*visible/);
  expect(rule).toMatch(/text-overflow\s*:\s*clip/);
  expect(rule).toMatch(/white-space\s*:\s*nowrap/);
  // 基础 td 规则仍可能带 ellipsis；来源单元格的复合选择器优先级必须更高。
  expect(".local-playlist-page .online-song-list td.online-source-cell".split(".").filter(Boolean)).toHaveLength(3);
});

it("queue collection-row CSS gives the source tag an auto column and keeps title/actions inside the drawer", () => {
  const css = readFileSync(resolve(process.cwd(), "src", "styles", "musicPlatformIcon.css"), "utf8");
  const rowRule = css.match(/\.mp-list-item\.mp-collection-row\s*\{([^}]*)\}/)?.[1] ?? "";
  expect(rowRule).toMatch(/display\s*:\s*grid/);
  expect(rowRule).toMatch(/grid-template-columns\s*:\s*18px minmax\(0,1fr\) auto 28px 22px 22px/);
  expect(rowRule).not.toMatch(/80px|40px/);
  expect(css).toMatch(/\.mp-collection-row > \.music-source-tag\s*\{[^}]*grid-column:3[^}]*justify-self:end/);
  expect(css).toMatch(/\.mp-collection-row > \.mp-fav-btn\s*\{[^}]*grid-column:4/);
  expect(css).toMatch(/\.mp-collection-row > button:nth-last-child\(2\):not\(\.mp-fav-btn\)\s*\{[^}]*grid-column:5/);
  expect(css).toMatch(/\.mp-collection-row > button:last-child\s*\{[^}]*grid-column:6/);
  // 正在播放/下一首目标行没有「移到下一首」按钮时，移除键跨末两列右对齐。
  expect(css).toMatch(/\.mp-collection-row:not\(:has\(> button:nth-last-child\(2\):not\(\.mp-fav-btn\)\)\) > button:last-child\s*\{[^}]*grid-column:5 \/ span 2/);
  // 新规则只作用于 MusicQueue 的 .mp-collection-row，不覆盖普通来源队列行。
  expect(css).not.toMatch(/\n\.mp-list-item\s*\{[^}]*grid-template-columns/);
});

it("pointer drag from a row commits once and suppresses the trailing click/double-click; buttons never start a drag", async () => {
  const { props, onReorder, onPlay } = await renderPlaylistPage();
  const rows = playlistRows();
  expect(rows.every(row => row.getAttribute("draggable") === null)).toBe(true);

  // 按在播放按钮上不应发起拖动（保证正常点击播放不被劫持）。
  const titleButton = rows[1].querySelector<HTMLElement>("button.online-song-title")!;
  fireEvent.pointerDown(titleButton, { button: 0, clientX: 48, clientY: 190 });
  fireEvent.pointerMove(window, { clientX: 48, clientY: 130 });
  fireEvent.pointerUp(window, { clientX: 48, clientY: 130 });
  expect(onReorder).not.toHaveBeenCalled();

  // 从行空白区域拖动：0 -> 2。
  await act(async () => { dragRow(rows[0], 2, 0); });
  expect(onReorder).toHaveBeenCalledExactlyOnceWith(0, 2);
  expect(document.documentElement.classList.contains("mp-pointer-reordering")).toBe(false);
  expect(frames.size).toBe(0);

  // 拖拽结束后的 click / dblclick 必须被吞掉，不能触发播放。
  fireEvent.click(rows[0].querySelector<HTMLElement>("button.online-song-title")!);
  fireEvent.doubleClick(rows[0]);
  expect(onPlay).not.toHaveBeenCalled();

  // 抑制窗口（350ms）过后，正常双击仍可播放。
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 380)); });
  fireEvent.doubleClick(rows[0]);
  expect(onPlay).toHaveBeenCalledWith(initialRows()[0]);
  expect(onPlay).toHaveBeenCalledTimes(1);
  // 普通双击未受影响的按钮点击仍调用播放。
  fireEvent.click(rows[0].querySelector<HTMLElement>("button.online-song-title")!);
  expect(onPlay).toHaveBeenCalledTimes(2);
  expect(props.onSort).not.toHaveBeenCalled();
});

it("failed playlist_reorder rolls the optimistic order back to the stored order and shows the error", async () => {
  world.failReorder = true;
  await openLocalPlaylist();
  fireEvent.click(screen.getByRole("button", { name: /自定义排序/ }));
  const rows = playlistRows();
  await act(async () => { dragRow(rows[0], 2, 0); });
  await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toContain("disk full"));
  await vi.waitFor(() => expect(playlistTitles()).toEqual(["晴天", "光年之外", "夜曲", "稻香"]));
  expect(world.reorders).toEqual([{ id: "p", orderedIds: ["i2", "i3", "i1", "i4"] }]);
  expect(world.rows.map(row => row.id)).toEqual(["i1", "i2", "i3", "i4"]);
});

/* ---------------- local library ---------------- */

it("local library pointer reorder saves wb_music_library_order_v1 and drives both display and playback order", async () => {
  const { player } = await import("../src/lib/player");
  const setQueue = vi.spyOn(player, "setQueue").mockResolvedValue(undefined);
  await renderLibrary();
  await screen.findByRole("button", { name: "晴天" });
  expect(libraryTitles()).toEqual(["晴天", "光年之外", "夜曲", "稻香"]);

  const custom = screen.getByRole("button", { name: /自定义排序/ });
  expect(custom.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(custom);
  expect(screen.getByRole("group", { name: "曲库批量操作" })).toBeTruthy();
  expect(screen.getByRole("button", { name: /自定义排序/ }).getAttribute("aria-pressed")).toBe("true");
  const rows = [...document.querySelectorAll<HTMLElement>(".mp-library-track")];
  expect(rows.map(row => row.dataset.reorderIndex)).toEqual(["0", "1", "2", "3"]);
  expect(rows.every(row => row.getAttribute("draggable") === null)).toBe(true);

  // 曲库拖动使用行内手柄（批量模式下仍然显示）。
  const grip = rows[0].querySelector<HTMLElement>(".mp-lib-grip");
  expect(grip).toBeTruthy();
  await act(async () => { dragRow(grip!, 2, 0); });

  expect(JSON.parse(localStorage.getItem("wb_music_library_order_v1") ?? "[]")).toEqual(["lib-2", "lib-3", "lib-1", "lib-4"]);
  await vi.waitFor(() => expect(libraryTitles()).toEqual(["光年之外", "夜曲", "晴天", "稻香"]));
  expect(setQueue).not.toHaveBeenCalled();
  expect(document.documentElement.classList.contains("mp-pointer-reordering")).toBe(false);

  // 拖拽结束后的 350ms click 抑制窗口内点击不会播放；窗口过后恢复正常。
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 380)); });

  // 新顺序立即用于播放：点第 3 行的「晴天」，队列按新顺序且 index=2。
  fireEvent.click(screen.getByRole("button", { name: "晴天" }));
  expect(setQueue).toHaveBeenCalledTimes(1);
  expect(setQueue.mock.calls[0][0].map(song => song.id)).toEqual(["lib-2", "lib-3", "lib-1", "lib-4"]);
  expect(setQueue.mock.calls[0][1]).toBe(2);
});

it("local library sort popover applies all seven modes and persists the library preference", async () => {
  localStorage.setItem("wb_music_play_counts_v1", JSON.stringify({ "local:lib-1": 1, "local:lib-2": 5, "local:lib-3": 3, "local:lib-4": 4 }));
  await renderLibrary();
  await screen.findByRole("button", { name: "晴天" });
  const cases: Array<[string, string, string[]]> = [
    ["按添加时间（新→旧）", "added-desc", ["稻香", "光年之外", "夜曲", "晴天"]],
    ["按添加时间（旧→新）", "added-asc", ["晴天", "夜曲", "光年之外", "稻香"]],
    ["按歌名（A→Z）", "title-asc", ["稻香", "光年之外", "晴天", "夜曲"]],
    ["按歌手（A→Z）", "artist-asc", ["光年之外", "稻香", "晴天", "夜曲"]],
    ["按播放次数（高→低）", "most-played", ["光年之外", "稻香", "夜曲", "晴天"]],
    ["按播放次数（低→高）", "least-played", ["晴天", "夜曲", "稻香", "光年之外"]],
    ["手动排序", "default", ["晴天", "光年之外", "夜曲", "稻香"]],
  ];
  for (const [label, mode, expected] of cases) {
    fireEvent.click(screen.getByRole("button", { name: "曲库排序方式" }));
    const dialog = screen.getByRole("dialog", { name: "曲库排序方式" });
    fireEvent.click(pickRadio(dialog, label));
    expect(libraryTitles()).toEqual(expected);
    expect(localStorage.getItem("wb_music_sort_mode_v1:library")).toBe(mode);
    expect(screen.getByRole("button", { name: /自定义排序/ }).getAttribute("aria-pressed")).toBe(mode === "default" ? "true" : "false");
    if (mode === "title-asc") {
      // 非手动序下指针拖动无效。
      const rows = [...document.querySelectorAll<HTMLElement>(".mp-library-track")];
      await act(async () => { dragRow(rows[0], 2, 0); });
      expect(localStorage.getItem("wb_music_library_order_v1")).toBeNull();
    }
  }
  // 表头也在 default -> title-asc -> title-desc -> default 间循环。
  fireEvent.click(screen.getByRole("button", { name: "按歌曲标题排序" }));
  expect(localStorage.getItem("wb_music_sort_mode_v1:library")).toBe("title-asc");
  expect(libraryTitles()).toEqual(["稻香", "光年之外", "晴天", "夜曲"]);
  fireEvent.click(screen.getByRole("button", { name: "按歌曲标题排序" }));
  expect(localStorage.getItem("wb_music_sort_mode_v1:library")).toBe("title-desc");
  expect(libraryTitles()).toEqual(["夜曲", "晴天", "光年之外", "稻香"]);
  fireEvent.click(screen.getByRole("button", { name: "按歌曲标题排序" }));
  expect(localStorage.getItem("wb_music_sort_mode_v1:library")).toBe("default");
  expect(libraryTitles()).toEqual(["晴天", "光年之外", "夜曲", "稻香"]);
});

it("local library keeps top/move/batch actions and reset custom order", async () => {
  // 已保存的手动顺序在加载时生效。
  localStorage.setItem("wb_music_library_order_v1", JSON.stringify(["lib-3", "lib-1", "lib-4", "lib-2"]));
  await renderLibrary();
  await screen.findByRole("button", { name: "夜曲" });
  expect(libraryTitles()).toEqual(["夜曲", "晴天", "稻香", "光年之外"]);

  // 单曲菜单：置顶。
  fireEvent.click(screen.getByRole("button", { name: "更多操作稻香" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "置顶" }));
  expect(JSON.parse(localStorage.getItem("wb_music_library_order_v1") ?? "[]")).toEqual(["lib-4", "lib-3", "lib-1", "lib-2"]);
  expect(libraryTitles()).toEqual(["稻香", "夜曲", "晴天", "光年之外"]);

  // 批量操作：上移。
  fireEvent.click(screen.getByRole("button", { name: "批量操作" }));
  expect(screen.getByRole("group", { name: "曲库批量操作" })).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 晴天" }));
  fireEvent.click(screen.getByRole("button", { name: "上移" }));
  expect(JSON.parse(localStorage.getItem("wb_music_library_order_v1") ?? "[]")).toEqual(["lib-4", "lib-1", "lib-3", "lib-2"]);
  expect(libraryTitles()).toEqual(["稻香", "晴天", "夜曲", "光年之外"]);
  fireEvent.click(screen.getByRole("button", { name: "退出批量" }));

  // 曲库设置：重置自定义顺序，恢复曲库原始顺序。
  fireEvent.click(screen.getByTitle("曲库总设置"));
  fireEvent.click(screen.getByRole("button", { name: "重置自定义顺序" }));
  expect(localStorage.getItem("wb_music_library_order_v1")).toBe("[]");
  expect(libraryTitles()).toEqual(["晴天", "光年之外", "夜曲", "稻香"]);
});

it("syncs a pristine active playlist queue after edits and sort changes without using the filtered subset", async () => {
  const { player } = await import("../src/lib/player");
  const playSong = vi.spyOn(player, "playSong").mockResolvedValue(undefined);
  const audio = player.audio;
  await player.playPlaylist(initialRows().map(row => row.song), 1, true, "p");
  expect(player.queue.map(song => song.id)).toEqual(["n1", "k1", "q1", "l1"]);
  expect(player.song?.id).toBe("k1");

  await openLocalPlaylist();
  // 页内筛选只影响当前表格，绝不能把筛选出的子集同步进播放队列。
  fireEvent.change(screen.getByLabelText("筛选歌单内歌曲"), { target: { value: "夜曲" } });
  await act(async () => { await Promise.resolve(); });
  expect(player.queue.map(song => song.id)).toEqual(["n1", "k1", "q1", "l1"]);

  // 指针拖动重排后，active 队列按完整新顺序同步，当前曲保持不重启。
  fireEvent.click(screen.getByRole("button", { name: /自定义排序/ }));
  const rows = playlistRows();
  await act(async () => { dragRow(rows[0], 2, 0); });
  await vi.waitFor(() => expect(playlistTitles()).toEqual(["光年之外", "夜曲", "晴天", "稻香"]));
  await vi.waitFor(() => expect(player.queue.map(song => song.id)).toEqual(["k1", "q1", "n1", "l1"]));
  expect(player.song?.id).toBe("k1");
  expect(player.index).toBe(0);
  expect(player.mixedQueue).toBe(true);
  expect(playSong).toHaveBeenCalledTimes(1);
  expect(player.audio).toBe(audio);

  // 排序弹层切到按歌名：queue 随显示顺序同步，当前曲的 index 跟随移动。
  fireEvent.click(screen.getByRole("button", { name: "歌单排序方式" }));
  const dialog = screen.getByRole("dialog", { name: "歌单排序方式" });
  fireEvent.click(pickRadio(dialog, "按歌名（A→Z）"));
  await vi.waitFor(() => expect(player.queue.map(song => song.id)).toEqual(["l1", "k1", "n1", "q1"]));
  expect(player.song?.id).toBe("k1");
  expect(player.index).toBe(1);
  expect(playSong).toHaveBeenCalledTimes(1);
  expect(player.audio).toBe(audio);
});

it("opening another playlist does not replace a pristine active queue (playlist id guard)", async () => {
  const { player } = await import("../src/lib/player");
  const playSong = vi.spyOn(player, "playSong").mockResolvedValue(undefined);
  await player.playPlaylist(initialRows().map(row => row.song), 1, true, "p");
  world.playlists = [
    { id: "p", name: "播放中的歌单", track_count: 4 },
    { id: "q", name: "另一歌单", track_count: 2 },
  ];
  const qRows: PlaylistItem[] = [
    { id: "q-i1", song: kugouSong, valid: true, reason: null, added_at: 10 },
    { id: "q-i2", song: qqSong, valid: true, reason: null, added_at: 20 },
  ];
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command, args) =>
    command === "playlist_items" && args?.id === "q" ? Promise.resolve(qRows) : base(command, args));

  const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
  render(<LocalPlaylists initialPlaylist={{ id: "p", name: "播放中的歌单", track_count: 4 }} />);
  await screen.findByRole("button", { name: "播放 晴天" });
  expect(player.queue.map(song => song.id)).toEqual(["n1", "k1", "q1", "l1"]);

  fireEvent.click(screen.getByRole("button", { name: /返回我的歌单/ }));
  await screen.findByText("另一歌单");
  fireEvent.click(screen.getByText("另一歌单"));
  await screen.findByRole("button", { name: "播放 光年之外" });
  await act(async () => { await Promise.resolve(); });
  // 另一歌单 Q 也包含当前正在播放的「光年之外」，但它不是起播歌单 p：不能改写当前队列。
  expect(player.queue.map(song => song.id)).toEqual(["n1", "k1", "q1", "l1"]);
  expect(player.song?.id).toBe("k1");
  expect(player.index).toBe(1);
  expect(player.queue.map(song => song.id)).not.toEqual(qRows.map(row => row.song.id));
  expect(playSong).toHaveBeenCalledTimes(1);
});

it("综合歌单勾选 2/4 首「播放所选」后切排序，不会把子集队列扩成整张歌单", async () => {
  const { player } = await import("../src/lib/player");
  vi.spyOn(player, "playSong").mockResolvedValue(undefined);
  world.playlists = [{ id: "p", name: "综合歌单", track_count: 4, combined: true }];
  const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
  render(<LocalPlaylists initialPlaylist={{ id: "p", name: "综合歌单", track_count: 4, combined: true }} />);
  await screen.findByRole("button", { name: "播放 晴天" });
  fireEvent.click(screen.getByRole("button", { name: "批量操作" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 晴天" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 光年之外" }));
  fireEvent.click(screen.getByRole("button", { name: "播放所选" }));
  expect(player.queue.map(song => song.id)).toEqual(["n1", "k1"]);
  expect(player.song?.id).toBe("n1");
  expect(player.index).toBe(0);

  // 切「按歌名」触发 syncActivePlaylist(全量, 同 id)；子集播放没有歌单快照，必须保持所选两首。
  fireEvent.click(screen.getByRole("button", { name: "按歌单歌曲标题排序" }));
  await act(async () => { await Promise.resolve(); });
  expect(player.queue.map(song => song.id)).toEqual(["n1", "k1"]);
  expect(player.index).toBe(0);
  expect(player.song?.id).toBe("n1");
});

it("local library pagination maps pointer row indices onto the full saved order (offset +100)", async () => {
  world.tracks = Array.from({ length: 102 }, (_, index) =>
    libTrack(`p-${String(index).padStart(3, "0")}`, `歌曲${String(index).padStart(3, "0")}`, "测试歌手", 1000 + index));
  await renderLibrary();
  await screen.findByRole("button", { name: "歌曲000" });
  expect(document.querySelectorAll(".mp-library-track")).toHaveLength(100);
  fireEvent.click(screen.getByRole("button", { name: "下一页" }));
  await vi.waitFor(() => expect(libraryTitles()).toEqual(["歌曲100", "歌曲101"]));

  const rows = [...document.querySelectorAll<HTMLElement>(".mp-library-track")];
  expect(rows.map(row => row.dataset.reorderIndex)).toEqual(["0", "1"]);
  await act(async () => { dragRow(rows[0], 1, 0); });

  const order = JSON.parse(localStorage.getItem("wb_music_library_order_v1") ?? "[]") as string[];
  expect(order).toHaveLength(102);
  expect(order.slice(98, 102)).toEqual(["p-098", "p-099", "p-101", "p-100"]);
  expect(order[0]).toBe("p-000");
  expect(libraryTitles()).toEqual(["歌曲101", "歌曲100"]);
}, 20000);

/* ---------------- 批量 + 手动序：整组拖拽 ---------------- */

it("moveSelectedGroupInOrder moves the whole selected block with single-reorder semantics", async () => {
  const { moveSelectedGroupInOrder, reorderArray } = await import("../src/lib/music/sort");
  const ids = ["a", "b", "c", "d", "e"];
  // 向下：选中 b,d，拖 b 到 e 之后 → 整组落到 e 之后，组内保持 b,d 顺序。
  expect(moveSelectedGroupInOrder(ids, new Set(["b", "d"]), 1, 4)).toEqual(["a", "c", "e", "b", "d"]);
  expect(moveSelectedGroupInOrder(ids, ["b", "d"], 1, 4)).toEqual(["a", "c", "e", "b", "d"]);
  // 向上：拖 d 到 a 之前 → 整组落到 a 之前。
  expect(moveSelectedGroupInOrder(ids, new Set(["b", "d"]), 3, 0)).toEqual(["b", "d", "a", "c", "e"]);
  // 选中组跨越首尾时也保持相对顺序。
  expect(moveSelectedGroupInOrder(ids, ["a", "e"], 0, 2)).toEqual(["b", "c", "a", "e", "d"]);
  expect(moveSelectedGroupInOrder(ids, ["a", "e"], 4, 2)).toEqual(["b", "a", "e", "c", "d"]);
  // 落点在选中组内：向上收敛到目标行原位置之前；整组原本已连续则不变。
  expect(moveSelectedGroupInOrder(ids, ["b", "d"], 3, 1)).toEqual(["a", "b", "d", "c", "e"]);
  expect(moveSelectedGroupInOrder(ids, ["b", "c"], 1, 2)).toEqual(ids);
  // 未选中被拖行、只选 1 首：与单条 reorderArray 完全一致。
  for (const [from, to] of [[2, 0], [0, 3], [4, 1]] as const) {
    expect(moveSelectedGroupInOrder(ids, ["b", "d"], from, to)).toEqual(reorderArray(ids, from, to));
    expect(moveSelectedGroupInOrder(ids, ["b"], from, to)).toEqual(reorderArray(ids, from, to));
  }
  // 无效/越界/相同索引：返回原顺序副本，不改入参。
  const original = [...ids];
  for (const [from, to] of [[1, 1], [-1, 2], [0, 9], [9, 0]] as const) {
    const result = moveSelectedGroupInOrder(ids, ["b", "d"], from, to);
    expect(result).toEqual(ids);
    expect(result).not.toBe(ids);
  }
  // 不存在/重复 id：忽略不存在项、按 id 去重；有效选中 ≤1 时退回单条。
  expect(moveSelectedGroupInOrder(ids, ["b", "b", "d", "ghost"], 1, 4)).toEqual(["a", "c", "e", "b", "d"]);
  expect(moveSelectedGroupInOrder(ids, ["ghost", "b"], 1, 4)).toEqual(reorderArray(ids, 1, 4));
  expect(moveSelectedGroupInOrder(ids, ["ghost"], 0, 2)).toEqual(reorderArray(ids, 0, 2));
  expect(ids).toEqual(original);
});

it("moveSelectedGroupInOrder never drops or duplicates ids and always yields a contiguous selected block", async () => {
  const { moveSelectedGroupInOrder } = await import("../src/lib/music/sort");
  const ids = ["a", "b", "c", "d", "e"];
  const selections = [["a", "c"], ["b", "d", "e"], ["a", "e"], ["c", "d"], ["a", "b", "c", "d", "e"], []];
  for (const selection of selections) {
    for (let from = 0; from < ids.length; from++) {
      for (let to = 0; to < ids.length; to++) {
        const result = moveSelectedGroupInOrder(ids, selection, from, to);
        expect([...result].sort()).toEqual([...ids].sort());
        if (from !== to && selection.length > 1 && selection.includes(ids[from])) {
          const positions = result.map((id, index) => selection.includes(id) ? index : -1).filter(index => index >= 0);
          expect(positions).toEqual(Array.from({ length: positions.length }, (_, offset) => positions[0] + offset));
          // 整组内部相对顺序保持不变。
          expect(result.filter(id => selection.includes(id))).toEqual(selection);
        }
      }
    }
  }
});

it("playlist page passes selected ids only for batch group drags and highlights the selected group", async () => {
  const { onReorder } = await renderPlaylistPage({ batch: true, checked: new Set(["i1", "i3"]) });
  expect(screen.getByText("拖动已勾选歌曲可整批移动")).toBeTruthy();
  const rows = playlistRows();

  // 拖动未选行：保持旧的两参单条调用。
  await act(async () => { dragRow(rows[1], 3, 1); });
  expect(onReorder.mock.calls.at(-1)).toEqual([1, 3]);

  // 拖动已选行：第三参为全部已选 ids；拖动中整组已选行 is-dragging，落点 drag-over 保留。
  beginDrag(rows[0].querySelector<HTMLElement>(".mp-batch-drag-handle")!, 0, 3);
  const dragging = playlistRows();
  expect(dragging.map(row => row.classList.contains("is-dragging"))).toEqual([true, false, true, false]);
  expect(dragging.map(row => row.classList.contains("is-group-dragging"))).toEqual([true, false, true, false]);
  expect(dragging[3].classList.contains("drag-over")).toBe(true);
  expect(dragging[3].classList.contains("is-dragging")).toBe(false);
  finishDrag(3);
  expect(onReorder).toHaveBeenCalledTimes(2);
  expect(onReorder.mock.calls.at(-1)).toEqual([0, 3, ["i1", "i3"]]);
  expect(document.documentElement.classList.contains("mp-pointer-reordering")).toBe(false);
  expect(frames.size).toBe(0);
});

it("playlist page keeps the two-argument onReorder contract when only one row is checked", async () => {
  const { onReorder } = await renderPlaylistPage({ batch: true, checked: new Set(["i1"]) });
  const rows = playlistRows();
  beginDrag(rows[0].querySelector<HTMLElement>(".mp-batch-drag-handle")!, 0, 2);
  expect(rows[0].classList.contains("is-dragging")).toBe(true);
  expect(rows[0].classList.contains("is-group-dragging")).toBe(false);
  expect(rows[2].classList.contains("is-dragging")).toBe(false);
  finishDrag(2);
  expect(onReorder).toHaveBeenCalledExactlyOnceWith(0, 2);
  expect(onReorder.mock.calls[0]).toHaveLength(2);
});

it("批量自定义排序拖动已勾选行会整组移动：一次落盘、回读、保持选中且不播放", async () => {
  const { player } = await import("../src/lib/player");
  const play = vi.spyOn(player, "playPlaylist").mockResolvedValue();
  await openLocalPlaylist();
  expect(screen.queryByText("拖动已勾选歌曲可整批移动")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /自定义排序/ }));
  expect(screen.getByText("拖动已勾选歌曲可整批移动")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 晴天" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 夜曲" }));
  expect(screen.getByText(/已选 2 首/)).toBeTruthy();

  const rows = playlistRows();
  const handle = rows[0].querySelector<HTMLElement>(".mp-batch-drag-handle");
  expect(handle).toBeTruthy();
  // 勾选「晴天」「夜曲」后把「晴天」拖到第 4 行「稻香」之后：整组落到稻香后面。
  beginDrag(handle!, 0, 3);
  const dragging = playlistRows();
  expect(dragging.map(row => row.classList.contains("is-dragging"))).toEqual([true, false, true, false]);
  expect(dragging[0].classList.contains("is-group-dragging")).toBe(true);
  expect(dragging[2].classList.contains("is-group-dragging")).toBe(true);
  expect(dragging[3].classList.contains("drag-over")).toBe(true);
  finishDrag(3);

  await vi.waitFor(() => expect(world.reorders).toEqual([{ id: "p", orderedIds: ["i2", "i4", "i1", "i3"] }]));
  await vi.waitFor(() => expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "playlist_items")).toHaveLength(2));
  await vi.waitFor(() => expect(playlistTitles()).toEqual(["光年之外", "稻香", "晴天", "夜曲"]));
  await act(async () => { await Promise.resolve(); });
  expect(world.reorders).toHaveLength(1);
  expect(playlistRows()).toHaveLength(4);
  // 回读后 ID 稳定：原勾选仍保留，未勾选歌曲仍存在且未勾选。
  expect((screen.getByRole("checkbox", { name: "选择 晴天" }) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole("checkbox", { name: "选择 夜曲" }) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole("checkbox", { name: "选择 光年之外" }) as HTMLInputElement).checked).toBe(false);
  expect((screen.getByRole("checkbox", { name: "选择 稻香" }) as HTMLInputElement).checked).toBe(false);
  expect(screen.getByText(/已选 2 首/)).toBeTruthy();
  expect(play).not.toHaveBeenCalled();
  expect(document.documentElement.classList.contains("mp-pointer-reordering")).toBe(false);
});

it("批量自定义排序拖动三首已选中的中间行，整组按原顺序上移到目标之前", async () => {
  await openLocalPlaylist();
  fireEvent.click(screen.getByRole("button", { name: /自定义排序/ }));
  for (const name of ["晴天", "夜曲", "稻香"]) {
    fireEvent.click(screen.getByRole("checkbox", { name: `选择 ${name}` }));
  }
  expect(screen.getByText(/已选 3 首/)).toBeTruthy();
  const rows = playlistRows();
  // 「夜曲」(index2) 上拖到「光年之外」(index1) 之前：三首已选跨越非连续区间，整体前置为连续块。
  await act(async () => { dragRow(rows[2], 1, 2); });
  await vi.waitFor(() => expect(world.reorders).toEqual([{ id: "p", orderedIds: ["i1", "i3", "i4", "i2"] }]));
  await vi.waitFor(() => expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "playlist_items")).toHaveLength(2));
  await vi.waitFor(() => expect(playlistTitles()).toEqual(["晴天", "夜曲", "稻香", "光年之外"]));
  await act(async () => { await Promise.resolve(); });
  expect(world.reorders).toHaveLength(1);
  expect(playlistRows()).toHaveLength(4);
  for (const name of ["晴天", "夜曲", "稻香"]) {
    expect((screen.getByRole("checkbox", { name: `选择 ${name}` }) as HTMLInputElement).checked).toBe(true);
  }
  expect((screen.getByRole("checkbox", { name: "选择 光年之外" }) as HTMLInputElement).checked).toBe(false);
  expect(screen.getByText(/已选 3 首/)).toBeTruthy();
});

it("批量自定义排序拖动未选行仍只移动该行，选中状态保持", async () => {
  await openLocalPlaylist();
  fireEvent.click(screen.getByRole("button", { name: /自定义排序/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 晴天" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 夜曲" }));
  const rows = playlistRows();
  // 拖动未勾选的「光年之外」(index1) 到「稻香」之后：只移动它自己，不带走已选歌曲。
  await act(async () => { dragRow(rows[1], 3, 1); });
  await vi.waitFor(() => expect(world.reorders).toEqual([{ id: "p", orderedIds: ["i1", "i3", "i4", "i2"] }]));
  await vi.waitFor(() => expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "playlist_items")).toHaveLength(2));
  await vi.waitFor(() => expect(playlistTitles()).toEqual(["晴天", "夜曲", "稻香", "光年之外"]));
  expect(world.reorders).toHaveLength(1);
  expect((screen.getByRole("checkbox", { name: "选择 晴天" }) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole("checkbox", { name: "选择 夜曲" }) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole("checkbox", { name: "选择 光年之外" }) as HTMLInputElement).checked).toBe(false);
});

it("综合收藏批量自定义排序拖动已勾选行时整组重排 keys，并保持勾选", async () => {
  const { player } = await import("../src/lib/player");
  const play = vi.spyOn(player, "playPlaylist").mockResolvedValue();
  localStorage.setItem("wb_music_favorites_v1", JSON.stringify([
    { key: "netease:n1", addedAt: 100, song: neteaseSong },
    { key: "kugou:k1", addedAt: 200, song: kugouSong },
    { key: "qqmusic:q1", addedAt: 300, song: qqSong },
    { key: "local:l1", addedAt: 400, song: localSong },
  ]));
  await renderPlaylists({ id: "__combined_favorites__", name: "综合收藏", track_count: 4, combined: true });
  await screen.findByRole("heading", { name: "综合收藏" });
  await screen.findByRole("button", { name: "播放 晴天" });
  fireEvent.click(screen.getByRole("button", { name: /自定义排序/ }));
  expect(screen.getByText("拖动已勾选歌曲可整批移动")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 晴天" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 夜曲" }));
  const rows = playlistRows();
  const handle = rows[0].querySelector<HTMLElement>(".mp-batch-drag-handle");
  // 综合收藏：勾选「晴天」(index0) 与「夜曲」(index2)，拖「晴天」到第 4 行「稻香」之后。
  await act(async () => { dragRow(handle!, 3, 0); });
  await vi.waitFor(() => expect(playlistTitles()).toEqual(["光年之外", "稻香", "晴天", "夜曲"]));
  const stored = JSON.parse(localStorage.getItem("wb_music_favorites_v1") ?? "[]") as Array<{ key: string }>;
  expect(stored.map(entry => entry.key)).toEqual(["kugou:k1", "local:l1", "netease:n1", "qqmusic:q1"]);
  expect(world.reorders).toHaveLength(0);
  expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "playlist_reorder")).toBe(false);
  expect((screen.getByRole("checkbox", { name: "选择 晴天" }) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole("checkbox", { name: "选择 夜曲" }) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole("checkbox", { name: "选择 光年之外" }) as HTMLInputElement).checked).toBe(false);
  expect(play).not.toHaveBeenCalled();
});

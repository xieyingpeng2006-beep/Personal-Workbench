import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { Song } from "../src/lib/player";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 180; readyState = 1; paused = true; ended = false; error: { code: number } | null = null;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; this.ended = false; this.error = null; }
  play = vi.fn(async () => { this.paused = false; this.dispatchEvent(new Event("play")); });
  pause() { this.paused = true; this.dispatchEvent(new Event("pause")); }
}

const song = (id: string, source = "netease"): Song => ({ id, source, name: id, artist: "artist", album: "", pic: "", durationMs: 0 });
const localSong = (id: string): Song => ({ ...song(id, "local"), localUrl: `blob:${id}` });

let frames: Map<number, FrameRequestCallback>;
let serial: number;
function tick() { act(() => { const pending = [...frames.values()]; frames.clear(); pending.forEach(fn => fn(16)); }); }
const rows = () => Array.from(document.querySelectorAll<HTMLElement>(".mp-queue-item"));

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal("Audio", AudioStub);
  vi.stubGlobal("PointerEvent", class extends MouseEvent {
    pointerId: number;
    pointerType = "mouse";
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  frames = new Map(); serial = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++serial, callback); return serial; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const index = this.dataset?.reorderIndex;
    const top = index === undefined ? 0 : 100 + Number(index) * 44;
    const height = index === undefined ? 0 : 44;
    return { x: 0, y: top, left: 0, right: 320, top, bottom: top + height, height, width: 320, toJSON() {} } as DOMRect;
  });
  vi.mocked(invoke).mockImplementation(name => Promise.resolve(name === "music_play_url" ? "queue-url" : ""));
  localStorage.clear();
});

afterEach(async () => {
  cleanup();
  (await import("../src/lib/player")).player.dispose();
  document.documentElement.classList.remove("mp-pointer-reordering");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** 起播混合来源综合队列 [l1, n2, l3, q4]，并按 MusicPlayer 的方式打开队列抽屉。 */
async function startMixedQueue(index = 1) {
  const { player } = await import("../src/lib/player");
  const songs = [localSong("l1"), song("n2"), localSong("l3"), song("q4", "qqmusic")];
  await player.playPlaylist(songs, index, true);
  const { MusicQueue } = await import("../src/components/music/PlayerParts");
  const view = render(<MusicQueue open onClose={() => {}} source={player.queueSource} />);
  await act(async () => {});
  return { player, view, songs };
}

describe("MusicQueue active view", () => {
  it("defaults to the active per-source queue instead of a stale mixed queue", async () => {
    const { player } = await import("../src/lib/player");
    await player.playPlaylist([song("m1"), song("m2", "kugou"), song("m3", "qqmusic")], 0, true);
    await player.playPlaylist([localSong("l1"), localSong("l2")], 0);
    expect(player.mixedQueue).toBe(false);
    expect(player.queueFor("mixed").map(song => song.id)).toEqual(["m1", "m2", "m3"]);

    const { MusicQueue } = await import("../src/components/music/PlayerParts");
    render(<MusicQueue open onClose={() => {}} source={player.queueSource} />);
    await act(async () => {});

    expect(screen.getByText("本地 · 播放队列（2）")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "当前音源" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "综合队列" }).getAttribute("aria-selected")).toBe("false");
    expect(rows()).toHaveLength(2);
    expect(document.querySelector(".mp-list-body")?.textContent).toContain("l1");
    expect(document.querySelector(".mp-list-body")?.textContent).not.toContain("m1");
    expect(document.querySelector(".mp-queue-item.on")?.textContent).toContain("l1");

    // 综合队列标签仍然保留，可以切换查看旧的综合队列快照。
    fireEvent.click(screen.getByRole("tab", { name: "综合队列" }));
    expect(screen.getByText("综合 · 播放队列（3）")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "综合队列" }).getAttribute("aria-selected")).toBe("true");
    expect(rows()).toHaveLength(3);
    expect(document.querySelector(".mp-list-body")?.textContent).toContain("m1");
    expect(document.querySelector(".mp-queue-item.on")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "当前音源" }));
    expect(screen.getByText("本地 · 播放队列（2）")).toBeTruthy();
    expect(document.querySelector(".mp-queue-item.on")?.textContent).toContain("l1");
  });

  it("defaults to the combined queue while it is active and follows playback switching to a source queue", async () => {
    const { player } = await import("../src/lib/player");
    await player.playPlaylist([localSong("l1"), song("n2"), song("k3", "kugou")], 1, true);
    const { MusicQueue } = await import("../src/components/music/PlayerParts");
    const view = render(<MusicQueue open onClose={() => {}} source={player.queueSource} />);
    await act(async () => {});

    expect(screen.getByText("综合 · 播放队列（3）")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "综合队列" }).getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector(".mp-queue-item.on")?.textContent).toContain("n2");

    // active 队列换成普通本地歌单后，即使抽屉没关也应回到当前音源视图。
    await act(async () => { await player.playPlaylist([localSong("a"), localSong("b")], 1); });
    view.rerender(<MusicQueue open onClose={() => {}} source={player.queueSource} />);
    expect(player.mixedQueue).toBe(false);
    expect(screen.getByText("本地 · 播放队列（2）")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "当前音源" }).getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector(".mp-queue-item.on")?.textContent).toContain("b");

    // 旧的综合队列仍可从标签切回去查看。
    fireEvent.click(screen.getByRole("tab", { name: "综合队列" }));
    expect(screen.getByText("综合 · 播放队列（3）")).toBeTruthy();
  });
});

describe("MusicQueue pointer reorder", () => {
  it("drags a row with pointer events, updates order and index, and suppresses the trailing click", async () => {
    const { player } = await startMixedQueue(1);
    const playAt = vi.spyOn(player, "playAt").mockResolvedValue();
    expect(rows().map(row => row.dataset.reorderIndex)).toEqual(["0", "1", "2", "3"]);
    expect(rows().every(row => !row.hasAttribute("draggable"))).toBe(true);

    fireEvent.pointerDown(rows()[0], { button: 0, clientX: 48, clientY: 122 });
    fireEvent.pointerMove(window, { clientX: 48, clientY: 232 });
    tick();
    // 拖动中只显示反馈，不改动播放器数据。
    expect(rows()[0].classList.contains("is-dragging")).toBe(true);
    expect(rows()[2].classList.contains("drag-over")).toBe(true);
    expect(rows()[0].classList.contains("drag-over")).toBe(false);
    expect(document.documentElement.classList.contains("mp-pointer-reordering")).toBe(true);
    expect(player.queue.map(song => song.id)).toEqual(["l1", "n2", "l3", "q4"]);

    fireEvent.pointerUp(window, { clientX: 48, clientY: 232 });
    // 行被移动到目标位置；当前播放的 n2 从索引 1 变为 0，仍是同一首歌。
    expect(player.queue.map(song => song.id)).toEqual(["n2", "l3", "l1", "q4"]);
    expect(player.index).toBe(0);
    expect(player.song?.id).toBe("n2");
    expect(rows().some(row => row.classList.contains("is-dragging") || row.classList.contains("drag-over"))).toBe(false);
    expect(document.documentElement.classList.contains("mp-pointer-reordering")).toBe(false);
    expect(frames.size).toBe(0);

    // 拖拽结束后紧跟的 click 被抑制，不会触发播放。
    const play = () => rows()[0].querySelector<HTMLElement>(".mp-collection-play")!;
    fireEvent.click(play());
    expect(playAt).not.toHaveBeenCalled();

    // 抑制窗口过后，普通点击恢复正常。
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 380)); });
    fireEvent.click(play());
    expect(playAt).toHaveBeenCalledWith(0, false, "mixed");
  });

  it("supports dragging from the grip handle and ignores motions below the drag threshold", async () => {
    const { player } = await startMixedQueue(1);

    const grip = rows()[2].querySelector<HTMLElement>(".mp-queue-grip");
    expect(grip?.getAttribute("title")).toBe("拖动调整顺序");
    fireEvent.pointerDown(grip!, { button: 0, clientX: 20, clientY: 210 });
    fireEvent.pointerMove(window, { clientX: 20, clientY: 110 });
    expect(rows()[2].classList.contains("is-dragging")).toBe(true);
    expect(rows()[0].classList.contains("drag-over")).toBe(true);
    fireEvent.pointerUp(window, { clientX: 20, clientY: 110 });
    // l3 拖到最前；当前播放的 n2 从索引 1 后移到 2，队列顺序与列表一致。
    expect(player.queue.map(song => song.id)).toEqual(["l3", "l1", "n2", "q4"]);
    expect(player.index).toBe(2);
    expect(player.song?.id).toBe("n2");

    // 等上一次拖拽的 click 抑制窗口结束后，再验证非拖拽点击。
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 380)); });

    // 小于阈值（6px）的抖动不算拖拽，也不会抑制随后的点击。
    const playAt = vi.spyOn(player, "playAt").mockResolvedValue();
    fireEvent.pointerDown(rows()[1], { button: 0, clientX: 60, clientY: 155 });
    fireEvent.pointerMove(window, { clientX: 60, clientY: 160 });
    fireEvent.pointerUp(window, { clientX: 60, clientY: 160 });
    expect(player.queue.map(song => song.id)).toEqual(["l3", "l1", "n2", "q4"]);
    expect(document.querySelector(".is-dragging, .drag-over")).toBeNull();
    fireEvent.click(rows()[1].querySelector<HTMLElement>(".mp-collection-play")!);
    expect(playAt).toHaveBeenCalledWith(1, false, "mixed");
    expect(frames.size).toBe(0);
  });

  it("keeps double-click play, context menu, favourite, move-next and remove buttons working without dragging", async () => {
    const { player } = await startMixedQueue(1);
    const playAt = vi.spyOn(player, "playAt").mockResolvedValue();

    // 双击行播放。
    fireEvent.doubleClick(rows()[2]);
    expect(playAt).toHaveBeenLastCalledWith(2, false, "mixed");

    // 右键菜单仍通过自定义事件打开。
    const context = vi.fn();
    window.addEventListener("wb-song-context", context);
    fireEvent.contextMenu(rows()[0]);
    window.removeEventListener("wb-song-context", context);
    expect(context).toHaveBeenCalledOnce();
    expect((context.mock.calls[0][0] as CustomEvent).detail.song.id).toBe("l1");

    // 从收藏按钮开始的指针移动不会启动拖拽。
    const heart = screen.getByRole("button", { name: "收藏 l1" });
    fireEvent.pointerDown(heart, { button: 0, clientX: 10, clientY: 110 });
    fireEvent.pointerMove(window, { clientX: 10, clientY: 220 });
    fireEvent.pointerUp(window, { clientX: 10, clientY: 220 });
    expect(player.queue.map(song => song.id)).toEqual(["l1", "n2", "l3", "q4"]);
    expect(document.querySelector(".is-dragging, .drag-over")).toBeNull();
    fireEvent.click(heart);
    expect(screen.getByRole("button", { name: "取消收藏 l1" }).getAttribute("aria-pressed")).toBe("true");

    // “移到下一首”和“移除”按钮仍按当前索引操作。
    fireEvent.click(screen.getByRole("button", { name: "移到下一首 q4" }));
    expect(player.queue.map(song => song.id)).toEqual(["l1", "n2", "q4", "l3"]);
    expect(player.index).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "从综合队列移除l3" }));
    expect(player.queue.map(song => song.id)).toEqual(["l1", "n2", "q4"]);
    expect(player.index).toBe(1);
    expect(player.song?.id).toBe("n2");
    expect(frames.size).toBe(0);
  });

  it("reorders the active per-source queue when the drawer shows 当前音源", async () => {
    const { player } = await import("../src/lib/player");
    await player.playPlaylist(["a", "b", "c", "d"].map(localSong), 1);
    const { MusicQueue } = await import("../src/components/music/PlayerParts");
    render(<MusicQueue open onClose={() => {}} source={player.queueSource} />);
    await act(async () => {});
    expect(screen.getByText("本地 · 播放队列（4）")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "当前音源" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "综合队列" }).getAttribute("aria-selected")).toBe("false");

    const playAt = vi.spyOn(player, "playAt").mockResolvedValue();
    fireEvent.pointerDown(rows()[0], { button: 0, clientX: 48, clientY: 122 });
    fireEvent.pointerMove(window, { clientX: 48, clientY: 232 });
    fireEvent.pointerUp(window, { clientX: 48, clientY: 232 });
    // 当前音源的队列被原地重排（不是写进综合队列），当前曲目 b 跟随移动到索引 0。
    expect(player.queue).toBe(player.queueFor("local"));
    expect(player.queue.map(song => song.id)).toEqual(["b", "c", "a", "d"]);
    expect(player.index).toBe(0);
    expect(player.song?.id).toBe("b");
    expect(player.queueFor("mixed")).toEqual([]);
    // 当前音源视图的行名称点击同样在拖拽后被抑制。
    fireEvent.click(rows()[0].querySelector<HTMLElement>(".mp-list-name")!);
    expect(playAt).not.toHaveBeenCalled();
  });
});

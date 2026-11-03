import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));
class AudioStub extends EventTarget {
  src = ""; currentTime = 0; volume = 1; duration = 300; paused = true; ended = false; error = null;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; }
  async play() { this.paused = false; this.dispatchEvent(new Event("play")); }
  pause() { this.paused = true; this.dispatchEvent(new Event("pause")); }
}
const artist = { id: "10763", name: "曾沛慈", avatar: "https://p1.music.126.net/avatar.jpg", brief: "歌手简介", fans: 322084, songCount: 113 };
const songs = Array.from({ length: 50 }, (_, i) => ({ source: "netease", id: String(i + 1), name: `热门歌曲${i + 1}`,
  artist: "曾沛慈", album: "专辑名称", pic: "https://p1.music.126.net/cover.jpg", duration_ms: 243000, fee: 1 }));
function mockReply(command: string) {
  if (command === "music_search") return songs.slice(0, 3);
  if (command === "netease_search_artists") return [artist];
  if (command === "netease_get_artist_detail") return artist;
  if (command === "netease_get_artist_songs") return songs;
  if (command === "music_account_status") return { status: "unconfigured" };
  if (command === "music_play_url") return "https://audio.test/song";
  if (command === "music_lyric") return "";
  return null;
}

it("browses a complete playlist without playback then replaces the queue at the clicked song", async () => {
  const detail = { id:"p",name:"测试歌单",trackCount:songs.length,creator:"创建者",playCount:12345,songs };
  vi.mocked(invoke).mockImplementation(async command => command==="netease_get_playlist_detail" ? detail : mockReply(command));
  const { OnlinePlaylistPage } = await import("../src/components/music/OnlinePlaylistPage");
  const { player } = await import("../src/lib/player");
  const set = vi.spyOn(player,"setQueue");
  render(<OnlinePlaylistPage playlist={detail} active onBack={()=>{}} />);
  await screen.findByRole("button",{name:"播放 热门歌曲25"});
  expect(screen.getByText("作者：创建者")).toBeTruthy(); expect(set).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"播放 热门歌曲25"}));
  await act(async()=>{});
  expect(player.queueFor("netease")).toHaveLength(50); expect(player.song?.id).toBe("25");
});
beforeEach(() => { vi.resetModules(); vi.resetAllMocks(); vi.stubGlobal("Audio", AudioStub);
  vi.mocked(invoke).mockImplementation(async command => mockReply(command)); });
afterEach(async () => { cleanup(); (await import("../src/lib/player")).player.dispose(); vi.unstubAllGlobals(); });
async function setup() {
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  const view = render(<MusicPlayer open onClose={() => {}} />); await act(async () => {});
  const input = screen.getByPlaceholderText("搜索网易云歌曲…");
  fireEvent.change(input, { target: { value: "曾沛慈" } });
  await act(async () => { fireEvent.click(screen.getByText("搜")); });
  return { view, input, MusicPlayer };
}
it("shows only the leading artist, expands namesakes without prefetching hidden songs", async () => {
  vi.mocked(invoke).mockImplementation(async command => command === "netease_search_artists"
    ? [artist, { ...artist, id: "2" }, { ...artist, id: "3" }, { ...artist, id: "4" }]
    : mockReply(command));
  await setup();
  expect(screen.getAllByText("进入歌手主页")).toHaveLength(1);
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "netease_get_artist_songs")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "展开其他 3 个同名歌手 ∨" }));
  expect(screen.getAllByText("进入歌手主页")).toHaveLength(4);
  expect(screen.getByRole("region", { name: "在线搜索结果" }).querySelectorAll("tbody tr")).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: "收起其他同名歌手 ∧" }));
  expect(screen.getAllByText("进入歌手主页")).toHaveLength(1);
});
it("renders full rows, adds without interrupting audio and reopens dismissed search without refetching", async () => {
  const { input } = await setup(); const { player } = await import("../src/lib/player");
  const audio = player.audio; audio.currentTime = 27;
  const panel = screen.getByRole("region", { name: "在线搜索结果" });
  expect(within(panel).getAllByText("4:03")).toHaveLength(3);
  expect(within(panel).getAllByText("VIP")).toHaveLength(3);
  expect(within(panel).getAllByText("专辑名称")).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: "添加 热门歌曲1 到在线播放队列" }));
  expect(player.queueFor("netease")).toHaveLength(1); expect(audio.currentTime).toBe(27); expect(audio.paused).toBe(true);
  const calls = vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_search").length;
  fireEvent.pointerDown(document.querySelector(".music-stage")!);
  expect(screen.queryByRole("region", { name: "在线搜索结果" })).toBeNull();
  fireEvent.click(input); expect(screen.getByRole("region", { name: "在线搜索结果" })).toBeTruthy();
  fireEvent.pointerDown(document.body); fireEvent.keyDown(input, { key: "Enter" });
  expect(screen.getByRole("region", { name: "在线搜索结果" })).toBeTruthy();
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "music_search")).toHaveLength(calls);
});
it("opens a 50-song artist page, preserves media while browsing, plays all and returns to retained search", async () => {
  await setup(); const { player } = await import("../src/lib/player");
  const audio = player.audio; audio.currentTime = 38;
  await act(async () => { fireEvent.click(screen.getByText("进入歌手主页")); });
  const page = screen.getByRole("region", { name: "歌手主页" });
  expect(within(page).getByRole("heading", { name: "曾沛慈" })).toBeTruthy();
  expect(within(page).getByText("322,084 位粉丝")).toBeTruthy();
  expect(within(page).getAllByRole("row")).toHaveLength(51);
  expect(player.audio).toBe(audio); expect(audio.currentTime).toBe(38); expect(audio.paused).toBe(true);
  await act(async () => { fireEvent.click(screen.getByText("▶ 播放全部")); });
  expect(player.queueFor("netease")).toHaveLength(50); expect(player.song?.id).toBe("1");
  expect(player.audio).toBe(audio);
  fireEvent.click(screen.getByText("← 返回搜索"));
  expect(screen.queryByRole("region", { name: "歌手主页" })).toBeNull();
  expect(screen.getByRole("region", { name: "在线搜索结果" })).toBeTruthy();
});
it("late artist enrichment cannot replace a new query or re-open dismissed results", async () => {
  let finish!: (value: unknown) => void;
  vi.mocked(invoke).mockImplementation(async command => command === "netease_search_artists"
    ? new Promise(resolve => { finish = resolve; }) : mockReply(command));
  const { input } = await setup();
  fireEvent.pointerDown(document.body);
  fireEvent.change(input, { target: { value: "别的歌手" } });
  await act(async () => { finish([artist]); });
  expect(screen.queryByText("进入歌手主页")).toBeNull();
  expect(screen.queryByRole("region", { name: "在线搜索结果" })).toBeNull();
});
it("artist/song failures show retry without hiding usable search results or inventing zero fans", async () => {
  vi.mocked(invoke).mockImplementation(async command => {
    if (command === "netease_get_artist_songs") throw "[network] 网络请求失败";
    if (command === "netease_get_artist_detail") return { ...artist, fans: null };
    return mockReply(command);
  });
  await setup(); expect(screen.getByText("热门歌曲暂未加载，可进入主页重试")).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByText("进入歌手主页")); });
  expect(screen.getByText("粉丝数暂未提供")).toBeTruthy(); expect(screen.getByRole("alert").textContent).toContain("网络请求失败");
  vi.mocked(invoke).mockImplementation(async command => mockReply(command));
  await act(async () => { fireEvent.click(screen.getByText("重试")); });
  expect(screen.getByRole("region", { name: "歌手主页" }).querySelectorAll("tbody tr")).toHaveLength(50);
});

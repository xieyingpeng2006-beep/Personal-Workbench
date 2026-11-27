import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));
class AudioStub extends EventTarget {
  src = ""; currentTime = 0; volume = 1; duration = 240; paused = true; ended = false; error = null;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; }
  async play() { this.paused = false; this.dispatchEvent(new Event("play")); }
  pause() { this.paused = true; this.dispatchEvent(new Event("pause")); }
}
const song = { source: "kugou", id: "gj7i4a5", name: "一个人想着一个人", artist: "曾沛慈", album: "终极一班2", pic: "", durationMs: 243000, fee: 1 };
const artist = { id: "7016", name: "曾沛慈", avatar: "", brief: "", fans: 225483, songCount: 408, verified: true };
beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks(); vi.stubGlobal("Audio", AudioStub);
  vi.mocked(invoke).mockImplementation(async name => {
    if (name === "music_account_status") return { status: "unconfigured" };
    if (name === "music_search") return [song];
    if (name === "kugou_search_artists") return [artist];
    if (name === "kugou_get_artist_detail") return artist;
    if (name === "kugou_get_artist_songs") return [song];
    if (name === "music_play_url") return "http://127.0.0.1:9999/media/fixture";
    if (name === "music_lyric") return "";
    return null;
  });
});
afterEach(async () => { cleanup(); (await import("../src/lib/player")).player.dispose(); vi.unstubAllGlobals(); });
it("preserves Kugou's unavailable or preview message instead of naming NetEase", async () => {
  const { playbackErrorMessage, MusicError } = await import("../src/lib/music/errors");
  const message = "酷狗当前仅提供试听片段";
  expect(playbackErrorMessage(new MusicError("unavailable", message), "kugou")).toBe(message);
});
it("routes Kugou search and artist pages without touching the NetEase queue", async () => {
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  const { player } = await import("../src/lib/player");
  player.addToQueue({ ...song, source: "netease", id: "original" });
  const audio = player.audio;
  render(<MusicPlayer open onClose={() => {}} />); await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "酷狗", exact: true }));
  fireEvent.change(screen.getByPlaceholderText("搜索酷狗歌曲…"), { target: { value: "曾沛慈" } });
  await act(async () => { fireEvent.click(screen.getByText("搜", { exact: true })); });
  fireEvent.click(await screen.findByRole("button", { name: "进入歌手主页" }));
  await screen.findByText("匹配作品（最多 100 首）");
  expect(invoke).toHaveBeenCalledWith("kugou_get_artist_detail", expect.objectContaining({ artistId: "7016", name: "曾沛慈" }));
  expect(player.audio).toBe(audio); expect(player.queueFor("netease")[0].id).toBe("original");
  fireEvent.click(screen.getByText("← 返回搜索"));
  fireEvent.click(screen.getByRole("button", { name: `添加 ${song.name} 到在线播放队列` }));
  expect(player.queueFor("kugou")).toHaveLength(1); expect(player.queueFor("netease")).toHaveLength(1);
});
it("does not highlight another platform's equal ID", async () => {
  const { player } = await import("../src/lib/player");
  await player.setQueue([{ ...song, source: "netease" }], 0);
  const { OnlineSongList } = await import("../src/components/music/OnlineSongList");
  const view = render(<OnlineSongList songs={[song]} label="酷狗列表" />);
  expect(view.container.querySelector("[aria-current=true]")).toBeNull();
});
it("does not fetch NetEase personal playlists from the Kugou drawer", async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (name, args) => {
    if (name === "music_account_status") return { status: "unverified", configured: true };
    if (name === "playlist_list") return [];
    if (name === "kugou_my_playlists") return [{id:"cloud_12",name:"个人歌单样本",trackCount:1,source:"kugou"}];
    return original(name, args);
  });
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  render(<MusicPlayer open onClose={() => {}} />); await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "酷狗", exact: true }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "我的歌单", exact: true })); });
  expect(screen.getByRole("dialog", { name: "我的歌单" })).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("tab", {name:"酷狗音乐歌单"})); });
  expect(await screen.findByText("个人歌单样本")).toBeTruthy();
  expect(screen.queryByText(/个人账号歌单同步暂不可用/)).toBeNull();
  expect(screen.getByRole("tab", {name:"网易云音乐歌单"})).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith("kugou_my_playlists", expect.objectContaining({requestId:expect.any(String)}));
  expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "music_my_playlists")).toBe(false);
});
it("keeps a partial official playlist visible without replacing or adding to queues", async () => {
  const detail = { id: "12", name: "歌单", trackCount: 57, creator: "作者", playCount: null, songs: [song], complete: false, notice: "官方网页仅返回部分歌曲" };
  vi.mocked(invoke).mockImplementation(async command => command === "kugou_get_playlist_detail" ? detail : null);
  const { OnlinePlaylistPage } = await import("../src/components/music/OnlinePlaylistPage");
  const { player } = await import("../src/lib/player"); const set = vi.spyOn(player, "setQueue");
  render(<OnlinePlaylistPage playlist={{ ...detail, source: "kugou" }} active onBack={() => {}} />);
  await screen.findByText(detail.notice);
  const play = screen.getByRole("button", { name: `播放 ${song.name}` }) as HTMLButtonElement;
  expect(play.disabled).toBe(true); fireEvent.click(play); expect(set).not.toHaveBeenCalled();
});
it("replaces a complete Kugou playlist queue only after selecting a song", async () => {
  const detail = { id: "12", name: "歌单", trackCount: 2, creator: "作者", playCount: null, songs: [song, { ...song, id: "other", name: "另一首" }], complete: true };
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (name, args) => name === "kugou_get_playlist_detail" ? detail : original(name, args));
  const { OnlinePlaylistPage } = await import("../src/components/music/OnlinePlaylistPage");
  const { player } = await import("../src/lib/player"); const set = vi.spyOn(player, "setQueue");
  render(<OnlinePlaylistPage playlist={{ ...detail, source: "kugou" }} active onBack={() => {}} />);
  const play = await screen.findByRole("button", { name: "播放 另一首" }); expect(set).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(play); });
  expect(player.queueFor("kugou")).toHaveLength(2); expect(player.song?.id).toBe("other");
});

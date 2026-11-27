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
const song = { source: "qqmusic", id: "qqtrack", name: "QQ测试曲", artist: "歌手", album: "专辑", pic: "", durationMs: 240000 };
const playlist = { source: "qqmusic", id: "123", name: "QQ测试歌单", trackCount: 1 };
beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks(); vi.stubGlobal("Audio", AudioStub);
  vi.mocked(invoke).mockImplementation(async (name, args) => {
    if (name === "music_account_status") return { status: "verified", configured: true };
    if (name === "playlist_list" || name === "qqmusic_search_artists") return [];
    if (name === "music_search") return [{ ...song, source: (args as {source:string}).source }];
    if (name === "qqmusic_my_playlists") return [playlist];
    if (name === "kugou_my_playlists") return [{...playlist, source:"kugou",id:"cloud_123",name:"酷狗个人歌单"}];
    if (name === "kugou_get_playlist_detail") return {...playlist,source:"kugou",id:"cloud_123",name:"酷狗个人歌单",creator:"作者",songs:[{...song,source:"kugou"}],complete:true};
    if (name === "qqmusic_get_playlist_detail") return { ...playlist, creator:"作者", songs:[song], complete:true };
    if (name === "music_play_url") return "http://127.0.0.1:9999/media/fixture";
    if (name === "music_lyric") return "";
    return null;
  });
});
afterEach(async () => { cleanup(); (await import("../src/lib/player")).player.dispose(); vi.unstubAllGlobals(); });

it("shows the combined and individual playlist tabs and opens QQ details without autoplay", async () => {
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  const { player } = await import("../src/lib/player"); const audio = player.audio, play = vi.spyOn(player, "setQueue");
  render(<MusicPlayer open onClose={() => {}} />); await act(async () => {});
  await act(async () => { fireEvent.click(screen.getByRole("button", { name:"我的歌单", exact:true })); });
  expect(screen.getAllByRole("tab").map(t => t.getAttribute("aria-label"))).toEqual(["综合歌单","网易云音乐歌单","酷狗音乐歌单","QQ音乐歌单","本地歌单"]);
  await act(async () => { fireEvent.click(screen.getByRole("tab", {name:"QQ音乐歌单"})); });
  fireEvent.click(await screen.findByText("QQ测试歌单"));
  await screen.findByRole("button", {name:"播放 QQ测试曲"});
  expect(invoke).toHaveBeenCalledWith("qqmusic_get_playlist_detail",expect.objectContaining({pid:"123"}));
  expect(play).not.toHaveBeenCalled(); expect(player.audio).toBe(audio);
  fireEvent.click(screen.getByText("← 返回我的歌单"));
  expect((await screen.findByRole("tab", {name:"QQ音乐歌单"})).getAttribute("aria-selected")).toBe("true");
});

it("routes QQ search, badge, queue and official login independently", async () => {
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  const { player } = await import("../src/lib/player");
  player.addToQueue({...song,source:"netease",id:"existing"});
  render(<MusicPlayer open onClose={() => {}} />); await act(async () => {});
  fireEvent.click(screen.getByRole("button",{name:"QQ音乐",exact:true}));
  fireEvent.change(screen.getByPlaceholderText("搜索QQ音乐歌曲…"),{target:{value:"测试"}});
  await act(async () => { fireEvent.click(screen.getByRole("button",{name:"搜",exact:true})); });
  expect(document.querySelector('.music-platform-badge[data-platform="qqmusic"]')?.textContent).toBe("QQ音乐");
  fireEvent.click(screen.getByRole("button",{name:"添加 QQ测试曲 到在线播放队列"}));
  expect(player.queueFor("qqmusic")).toHaveLength(1); expect(player.queueFor("netease")[0].id).toBe("existing");
  fireEvent.click(screen.getByRole("button",{name:"账号",exact:true}));
  await act(async () => { fireEvent.click(screen.getByRole("button",{name:/打开官方登录窗口/})); });
  expect(invoke).toHaveBeenCalledWith("open_qqmusic_login_webview");
  expect(vi.mocked(invoke).mock.calls.some(([name])=>name === "open_netease_login_webview")).toBe(false);
});

it("loads personal Kugou playlists in the drawer without substituting public recommendations", async () => {
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  const { player } = await import("../src/lib/player"); const play = vi.spyOn(player,"setQueue");
  render(<MusicPlayer open onClose={()=>{}} />); await act(async()=>{});
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"我的歌单",exact:true}));});
  await act(async()=>{fireEvent.click(screen.getByRole("tab",{name:"酷狗音乐歌单"}));});
  fireEvent.click(await screen.findByText("酷狗个人歌单"));
  await screen.findByRole("button",{name:"播放 QQ测试曲"});
  expect(invoke).toHaveBeenCalledWith("kugou_my_playlists",expect.objectContaining({requestId:expect.any(String)}));
  expect(invoke).toHaveBeenCalledWith("kugou_get_playlist_detail",expect.objectContaining({pid:"cloud_123"}));
  expect(vi.mocked(invoke).mock.calls.some(([name])=>name==="kugou_search_playlists")).toBe(false);
  expect(play).not.toHaveBeenCalled();
});

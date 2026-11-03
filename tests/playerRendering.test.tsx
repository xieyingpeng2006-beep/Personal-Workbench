import { Profiler } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));
class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 120; paused = true; error = null;
  ended = false;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; this.ended = false; }
  play = vi.fn(async () => { this.paused = false; this.dispatchEvent(new Event("play")); });
  pause() { this.paused = true; this.dispatchEvent(new Event("pause")); }
}
beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks(); vi.stubGlobal("Audio", AudioStub);
  vi.mocked(invoke).mockImplementation((name) => Promise.resolve(name === "music_play_url" ? "url" : name === "music_lyric" ? "[00:00]first\n[00:30]second" : name === "music_account_status" ? { status: "unconfigured" } : false));
});
afterEach(async () => { cleanup(); (await import("../src/lib/player")).player.dispose(); vi.unstubAllGlobals(); });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}

it("changing the current online song only redraws the old and new highlighted rows", async () => {
  const { player } = await import("../src/lib/player");
  const { OnlineSongList } = await import("../src/components/music/OnlineSongList");
  const reads = Array.from({ length: 100 }, () => 0);
  const songs = reads.map((_, i) => ({ id: String(i), source: "netease", get name() { reads[i]++; return `song-${i}`; }, artist: "artist", album: "album", pic: "", durationMs: 120000 }));
  player.queue = songs; player.index = 0;
  render(<OnlineSongList songs={songs} label="歌曲" />);
  await act(async () => {}); reads.fill(0);
  act(() => { player.index = 1; player.emit(); });
  expect(reads[0]).toBeGreaterThan(0); expect(reads[1]).toBeGreaterThan(0);
  expect(reads.slice(2).every(count => count === 0)).toBe(true);
  expect(document.querySelector('tr[aria-current="true"]')?.textContent).toContain("song-1");
  const add = screen.getByRole("button", { name: "添加 song-5 到在线播放队列" });
  expect(add).toBeTruthy();
});

it("source tabs display only their own queue and clearing an inactive local queue keeps online playback", async () => {
  const { player } = await import("../src/lib/player");
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  await player.setQueue([{ id: "online", source: "netease", name: "在线测试歌", artist: "", album: "", pic: "", durationMs: 120000 }], 0);
  player.addToQueue({ id: "local", source: "local", name: "本地测试歌", artist: "", album: "", pic: "", durationMs: 120000, localUrl: "blob:test" });
  player.audio.currentTime = 27;
  const audio = player.audio;
  render(<MusicPlayer open onClose={() => {}} />);
  await act(async () => {});
  fireEvent.click(screen.getByTitle("列表"));
  expect(screen.getByText("在线 · 网易云 · 播放队列（1）")).toBeTruthy();
  expect(document.querySelector(".mp-list-body")?.textContent).not.toContain("本地测试歌");
  fireEvent.click(screen.getByText("本地曲库"));
  expect(screen.getByText("本地 · 播放队列（1）")).toBeTruthy();
  expect(document.querySelector(".mp-list-body")?.textContent).toContain("本地测试歌");
  expect(document.querySelector(".mp-list-body")?.textContent).not.toContain("在线测试歌");
  fireEvent.click(screen.getByLabelText("清空本地队列"));
  expect(player.queueFor("local")).toHaveLength(0);
  fireEvent.click(screen.getByText("网易云"));
  expect(screen.getByText("在线 · 网易云 · 播放队列（1）")).toBeTruthy();
  expect(player.audio).toBe(audio);
  expect(audio.currentTime).toBe(27);
  expect(audio.paused).toBe(false);
});

it("playing an item in the displayed local queue selects local media without deleting the online queue", async () => {
  const { player } = await import("../src/lib/player");
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  await player.setQueue([{ id: "online", source: "netease", name: "在线测试歌", artist: "", album: "", pic: "", durationMs: 0 }], 0);
  player.addToQueue({ id: "local", source: "local", name: "本地测试歌", artist: "", album: "", pic: "", durationMs: 0, localUrl: "blob:test" });
  render(<MusicPlayer open onClose={() => {}} />);
  await act(async () => {});
  fireEvent.click(screen.getByTitle("列表")); fireEvent.click(screen.getByText("本地曲库"));
  await act(async () => { fireEvent.click(screen.getByText("本地测试歌")); });
  expect(player.audio.src).toBe("blob:test");
  expect(player.queueFor("netease")).toHaveLength(1);
  expect(document.querySelector(".mp-list-item.on")?.textContent).toContain("本地测试歌");
  fireEvent.click(screen.getByText("网易云"));
  expect(document.querySelector(".mp-list-item.on")).toBeNull();
  expect(player.audio.src).toBe("blob:test");
});

it("time updates render progress without rerendering queue, controls or unchanged lyrics", async () => {
  const { player } = await import("../src/lib/player");
  const { MusicProgress, MusicLyrics, MusicQueue, MusicControls } = await import("../src/components/music/PlayerParts");
  await player.setQueue([{ id: "a", source: "netease", name: "song", artist: "artist", album: "", pic: "", durationMs: 120000 }], 0);
  // Lyrics load independently of audio; wait for that result before profiling it.
  await vi.waitFor(() => expect(player.lyrics).toContain("second"));
  const progress = vi.fn(), lyrics = vi.fn(), queue = vi.fn(), controls = vi.fn();
  render(<>
    <Profiler id="progress" onRender={progress}><MusicProgress /></Profiler>
    <Profiler id="lyrics" onRender={lyrics}><MusicLyrics /></Profiler>
    <Profiler id="queue" onRender={queue}><MusicQueue open onClose={() => {}} /></Profiler>
    <Profiler id="controls" onRender={controls}><MusicControls onToggleList={() => {}} /></Profiler>
  </>);
  const counts = [lyrics.mock.calls.length, queue.mock.calls.length, controls.mock.calls.length];
  for (const time of [1, 2, 3, 4]) {
    act(() => { player.audio.currentTime = time; player.audio.dispatchEvent(new Event("timeupdate")); });
  }
  expect(progress.mock.calls.length).toBeGreaterThan(1);
  expect([lyrics.mock.calls.length, queue.mock.calls.length, controls.mock.calls.length]).toEqual(counts);
  act(() => { player.audio.currentTime = 31; player.audio.dispatchEvent(new Event("timeupdate")); });
  expect(lyrics.mock.calls.length).toBeGreaterThan(counts[0]);
  expect(screen.getByText("second").classList.contains("on")).toBe(true);
});

it("unmounting UI unsubscribes without stopping the singleton audio", async () => {
  const { player } = await import("../src/lib/player");
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  const subscribe = player.sub.bind(player);
  const unsubscribes: ReturnType<typeof vi.fn>[] = [];
  vi.spyOn(player, "sub").mockImplementation((listener) => {
    const remove = vi.fn(subscribe(listener));
    unsubscribes.push(remove);
    return remove;
  });
  const { unmount } = render(<MusicPlayer open onClose={() => {}} />);
  await act(async () => { await player.setQueue([{ id: "a", source: "netease", name: "song", artist: "", album: "", pic: "", durationMs: 120000 }], 0); });
  const audio = player.audio;
  unmount();
  expect(unsubscribes.length).toBeGreaterThan(1);
  for (const remove of unsubscribes) expect(remove).toHaveBeenCalledOnce();
  expect(audio.paused).toBe(false);
  act(() => { audio.currentTime = 10; audio.dispatchEvent(new Event("timeupdate")); });
  expect(document.querySelector(".mp-mask")).toBeNull();
});

it("account save success invalidates URLs; failed saves retain them", async () => {
  const { player } = await import("../src/lib/player");
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  const clear = vi.spyOn(player, "invalidateUrls");
  render(<MusicPlayer open onClose={() => {}} />);
  await act(async () => {});
  fireEvent.click(screen.getByTitle("网易云账号配置"));
  fireEvent.change(screen.getByPlaceholderText("网页版 Cookie 里的 MUSIC_U 值"), { target: { value: "test-only-cookie" } });
  vi.mocked(invoke).mockRejectedValueOnce(new Error("save failed"));
  await act(async () => { fireEvent.click(screen.getAllByText("保存")[0]); });
  expect(clear).not.toHaveBeenCalled(); expect(screen.getByRole("alert").textContent).toContain("save failed");
  await act(async () => { fireEvent.click(screen.getAllByText("保存")[0]); });
  expect(clear).toHaveBeenCalledOnce();
});

it("empty search displays an empty result while service errors retain their friendly message", async () => {
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  render(<MusicPlayer open onClose={() => {}} />);
  await act(async () => {});
  const search = screen.getByPlaceholderText("搜索网易云歌曲…");
  fireEvent.change(search, { target: { value: "无结果" } });
  vi.mocked(invoke).mockResolvedValueOnce([]);
  await act(async () => { fireEvent.click(screen.getByText("搜")); });
  expect(screen.getByText("没有搜到结果")).toBeTruthy();
  fireEvent.change(search, { target: { value: "测试" } });
  vi.mocked(invoke).mockRejectedValueOnce("[service] 网易云服务返回错误（code 500）");
  await act(async () => { fireEvent.click(screen.getByText("搜")); });
  expect(screen.getByText("网易云服务返回错误（code 500）")).toBeTruthy();
  expect(screen.queryByText("没有搜到结果")).toBeNull();
  expect(document.body.textContent).not.toContain("[service]");
});

it("a rejected main search shows its real error and retains prior results and queues", async () => {
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  const { player } = await import("../src/lib/player");
  player.addToQueue({ id: "queued", source: "netease", name: "队列歌", artist: "", album: "", pic: "", durationMs: 10000 });
  render(<MusicPlayer open onClose={() => {}} />); await act(async () => {});
  fireEvent.change(screen.getByPlaceholderText("搜索网易云歌曲…"), { target: { value: "成功词" } });
  vi.mocked(invoke).mockResolvedValueOnce([{ source: "netease", id: "found", name: "保留结果歌", artist: "作者" }]);
  await act(async () => { fireEvent.click(screen.getByText("搜")); });
  const queue = player.queueFor("netease"), audio = player.audio;
  fireEvent.change(screen.getByPlaceholderText("搜索网易云歌曲…"), { target: { value: "失败词" } });
  vi.mocked(invoke).mockRejectedValueOnce("[upstream_rejected] 网易云服务暂时拒绝请求（code 405）");
  await act(async () => { fireEvent.click(screen.getByText("搜")); });
  expect(screen.getByText("网易云服务暂时拒绝请求（code 405）")).toBeTruthy();
  expect(screen.getByText("保留结果歌")).toBeTruthy();
  expect(screen.getByText("保留上次成功搜索：成功词")).toBeTruthy();
  expect(player.queueFor("netease")).toBe(queue); expect(player.audio).toBe(audio);
});

it("failed credential saves retain the form and input for retry", async () => {
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  render(<MusicPlayer open onClose={() => {}} />);
  await act(async () => {});
  fireEvent.click(screen.getByTitle("网易云账号配置"));
  const input = screen.getByPlaceholderText("网页版 Cookie 里的 MUSIC_U 值") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "test-only-cookie" } });
  vi.mocked(invoke).mockRejectedValueOnce("disk full");
  await act(async () => { fireEvent.click(screen.getAllByText("保存")[0]); });
  expect(input.value).toBe("test-only-cookie");
  expect(screen.getByRole("alert").textContent).toContain("disk full");
  await act(async () => { fireEvent.click(screen.getAllByText("保存")[0]); });
  expect((screen.getByPlaceholderText("网页版 Cookie 里的 MUSIC_U 值") as HTMLInputElement).value).toBe("test-only-cookie");
});

it("account clear discards a late playlist without changing the current queue or audio", async () => {
  const old = deferred<Array<{ id: number; name: string; trackCount: number }>>();
  vi.mocked(invoke).mockImplementation((name, args) => Promise.resolve(name === "music_account_status" ? { status: args?.platform === "netease" ? "unverified" : "unconfigured" }
    : name === "music_play_url" ? "url" : name === "music_lyric" ? "" : name === "music_my_playlists" ? old.promise : undefined));
  const { player } = await import("../src/lib/player");
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  await player.setQueue([{ id: "1", source: "netease", name: "当前歌", artist: "", album: "", pic: "", durationMs: 120000 }], 0);
  const audio = player.audio;
  audio.currentTime = 23;
  render(<MusicPlayer open onClose={() => {}} />);
  await act(async () => {});
  fireEvent.click(screen.getByText("我的歌单"));
  fireEvent.click(screen.getByTitle("网易云账号配置"));
  await act(async () => { fireEvent.click(screen.getByText("清除")); });
  await act(async () => { old.resolve([{ id: 12, name: "旧账号歌单", trackCount: 1 }]); });
  expect(screen.queryByText("旧账号歌单")).toBeNull();
  expect(player.song?.id).toBe("1");
  expect(player.audio).toBe(audio);
  expect(audio.paused).toBe(false);
  expect(audio.currentTime).toBe(23);
  expect(document.body.textContent).not.toContain("请求已取消");
});

it("successful credential commit after UI unmount still invalidates without stopping buffered audio", async () => {
  const commit = deferred<void>();
  const { player } = await import("../src/lib/player");
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  const clear = vi.spyOn(player, "invalidateUrls");
  await player.setQueue([{ id: "1", source: "netease", name: "当前歌", artist: "", album: "", pic: "", durationMs: 120000 }], 0);
  const audio = player.audio;
  audio.currentTime = 19;
  const { unmount } = render(<MusicPlayer open onClose={() => {}} />);
  await act(async () => {});
  fireEvent.click(screen.getByTitle("网易云账号配置"));
  fireEvent.change(screen.getByPlaceholderText("网页版 Cookie 里的 MUSIC_U 值"), { target: { value: "test-only-cookie" } });
  vi.mocked(invoke).mockReturnValueOnce(commit.promise);
  fireEvent.click(screen.getAllByText("保存")[0]);
  unmount();
  await act(async () => { commit.resolve(); });
  expect(clear).toHaveBeenCalledOnce();
  expect(player.audio).toBe(audio);
  expect(audio.paused).toBe(false);
  expect(audio.currentTime).toBe(19);
});

it("discarded old-account lyrics do not show a cancellation failure or stop playback", async () => {
  const lyrics = deferred<string>();
  vi.mocked(invoke).mockImplementation(name => Promise.resolve(name === "music_play_url" ? "url"
    : name === "music_lyric" ? lyrics.promise : undefined));
  const { player } = await import("../src/lib/player");
  const { musicService } = await import("../src/lib/music/service");
  await player.setQueue([{ id: "1", source: "netease", name: "当前歌", artist: "", album: "", pic: "", durationMs: 120000 }], 0);
  await musicService.clearAccount("netease");
  lyrics.resolve("旧账号歌词");
  await act(async () => {});
  expect(player.lyrics).toBe("");
  expect(player.error).toBe("");
  expect(player.audio.paused).toBe(false);
});

it.each([
  ["netease", "auth_required", "Cookie 无效，请检查账号凭证"],
  ["netease", "timeout", "账号验证超时，请稍后重试，未保存"],
  ["netease", "auth_required", "账号已过期，请重新配置 cookie"],
  ["netease", "service", "账号验证服务暂不可用"],
])("%s %s validation failure retains the saved input, invalidates old URLs and shows a gentle Toast", async (platform, kind, _message) => {
  const { player } = await import("../src/lib/player");
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  const clear = vi.spyOn(player,"invalidateUrls"), toast = vi.fn();
  render(<MusicPlayer open onClose={() => {}} showToast={toast} />);
  await act(async () => {});
  fireEvent.click(screen.getByTitle("网易云账号配置"));
  const index = platform === "netease" ? 0 : 1;
  const input = screen.getByPlaceholderText("网页版 Cookie 里的 MUSIC_U 值") as HTMLInputElement;
  fireEvent.change(input,{target:{value:"123456"}});
  let saved = false;
  vi.mocked(invoke).mockImplementation(async (command,args) => {
    if(command === "set_music_cookie") { saved = true; return; }
    if(command === "music_account_status") return {status:saved && args?.platform === platform ? "unverified" : "unconfigured",configured:saved && args?.platform === platform,failure_code:kind,checked_at:1};
  });
  await act(async () => { fireEvent.click(screen.getAllByText("保存")[index]); });
  expect(input.value).toBe("123456"); expect(input.disabled).toBe(false);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(toast).toHaveBeenCalledWith("账号已保存，但暂无法在线验证（可能受网络或风控影响）");
  expect(clear).toHaveBeenCalledOnce();
  expect(screen.getByText("已保存/未验证")).toBeTruthy();  expect(document.querySelectorAll(".mp-plat-tag.on").length).toBe(0);
});

it("durable save waits without clearing the account input or allowing repeated submits", async () => {
  const commit = deferred<void>();
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  render(<MusicPlayer open onClose={() => {}} />);
  await act(async () => {});
  fireEvent.click(screen.getByTitle("网易云账号配置"));
  const netease = screen.getByPlaceholderText("网页版 Cookie 里的 MUSIC_U 值") as HTMLInputElement;
  fireEvent.change(netease,{target:{value:"test-only-token"}});
  vi.mocked(invoke).mockReturnValueOnce(commit.promise);
  fireEvent.click(screen.getAllByText("保存")[0]);
  expect(netease.value).toBe("test-only-token");
  expect(netease.disabled).toBe(true);
  const buttons = screen.getAllByText("保存中…") as HTMLButtonElement[];
  expect(buttons.every(button=>button.disabled)).toBe(true);
  fireEvent.click(buttons[0]);
  expect(vi.mocked(invoke).mock.calls.filter(call=>call[0]==="set_music_cookie")).toHaveLength(1);
  await act(async () => { commit.resolve(); });
  expect((screen.getByPlaceholderText("网页版 Cookie 里的 MUSIC_U 值") as HTMLInputElement).value).toBe("test-only-token");
});

it("empty save is rejected and never silently clears a configured account", async () => {
  vi.mocked(invoke).mockImplementation((name,args)=>Promise.resolve(name === "music_account_status" ? { status: args?.platform === "netease" ? "unverified" : "unconfigured" } : false));
  const { MusicPlayer } = await import("../src/components/MusicPlayer");
  render(<MusicPlayer open onClose={() => {}} />); await act(async () => {});
  fireEvent.click(screen.getByTitle("网易云账号配置"));
  await act(async () => { fireEvent.click(screen.getAllByText("保存")[0]); });
  expect(screen.getByRole("alert").textContent).toContain("Cookie 不能为空");
  expect(screen.getByText("清除")).toBeTruthy();
  expect(vi.mocked(invoke).mock.calls.filter(call=>call[0]==="set_music_cookie")).toHaveLength(0);
});

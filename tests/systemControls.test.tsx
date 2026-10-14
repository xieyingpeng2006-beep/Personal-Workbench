import { act, cleanup, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { SystemControls } from "../src/lib/systemControls";
import type { Song } from "../src/lib/player";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
type Handler = (event: { payload: unknown }) => void;
const listeners = new Set<Handler>();
let bridges: SystemControls[] = [];
const song = (id: string): Song => ({ source: "local", id, name: id, artist: "", album: "", pic: "", durationMs: 100000, localUrl: "blob:" + id });
const flush = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function fakePlayer() {
  const subscribers = new Set<() => void>();
  return {
    playing: false, loading: false, song: song("a"), queue: [song("a"), song("b")],
    sub: (callback: () => void) => { subscribers.add(callback); return () => { subscribers.delete(callback); }; },
    toggle: vi.fn(), prev: vi.fn(), next: vi.fn(),
    emit: () => subscribers.forEach(callback => callback()), subscribers,
  };
}
async function connect(player = fakePlayer(), onError = vi.fn()) {
  const { SystemControls } = await import("../src/lib/systemControls");
  const bridge = new SystemControls(player, onError); bridges.push(bridge);
  await bridge.ready; await flush();
  return { bridge, player, onError };
}
function send(bridge: SystemControls, action: string, sequence = 1, session = bridge.session) {
  for (const handler of [...listeners]) handler({ payload: { action, sequence, session } });
}
function calls(name: string) { return vi.mocked(invoke).mock.calls.filter(call => call[0] === name); }

class AudioStub extends EventTarget {
  static instances: AudioStub[] = [];
  src = ""; currentSrc = ""; currentTime = 0; duration = 100;
  volume = 1; paused = true; ended = false; error: unknown = null;
  constructor() { super(); AudioStub.instances.push(this); }
  play = vi.fn(async () => { this.paused = false; this.ended = false; this.currentSrc = this.src; this.dispatchEvent(new Event("play")); });
  pause = vi.fn(() => { this.paused = true; this.dispatchEvent(new Event("pause")); });
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; this.currentSrc = ""; this.ended = false; }
}

beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks(); localStorage.clear(); listeners.clear(); bridges = [];
  AudioStub.instances = []; vi.stubGlobal("Audio", AudioStub);
  vi.mocked(listen).mockImplementation(async (_event, handler) => {
    listeners.add(handler as Handler);
    return () => { listeners.delete(handler as Handler); };
  });
  vi.mocked(invoke).mockImplementation(async name => name === "system_player_connect" ? [] : "");
});
afterEach(async () => {
  cleanup(); bridges.forEach(bridge => bridge.dispose()); await flush();
  const owner = (globalThis as Record<symbol, { dispose(): void }>)[Symbol.for("personal-workbench.audio-owner")];
  owner?.dispose(); vi.unstubAllGlobals();
});

it("listens before connecting and publishes the initial player state", async () => {
  const { bridge, player } = await connect();
  expect(vi.mocked(listen).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(invoke).mock.invocationCallOrder[0]);
  expect(calls("system_player_connect")[0][1]).toEqual({ session: bridge.session, snapshot: { playing: false, loading: false, hasSong: true, hasQueue: true } });
  expect(player.subscribers.size).toBe(1);
  expect(AudioStub.instances).toHaveLength(0);
});

it("routes all three controls exactly once and ignores stale, duplicate and invalid events", async () => {
  const { bridge, player } = await connect();
  send(bridge, "toggle", 1, "old-session"); send(bridge, "unknown", 99);
  send(bridge, "toggle", 1); send(bridge, "toggle", 1); send(bridge, "next", 2); send(bridge, "previous", 3);
  send(bridge, "next", 2); send(bridge, "toggle", NaN);
  expect(player.toggle).toHaveBeenCalledTimes(1); expect(player.next).toHaveBeenCalledTimes(1); expect(player.prev).toHaveBeenCalledTimes(1);
});

it("publishes UI changes with increasing versions without timeupdate traffic", async () => {
  const { player } = await connect();
  player.emit(); player.emit(); await flush();
  expect(calls("system_player_sync")).toHaveLength(0);
  player.playing = true; player.emit(); await flush();
  player.playing = false; player.emit(); await flush();
  expect(calls("system_player_sync").map(call => call[1]?.version)).toEqual([1, 2]);
  expect(calls("system_player_sync")[1][1]?.snapshot).toMatchObject({ playing: false });
});

it("captures changes while the connection handshake is in flight", async () => {
  const pending = deferred<string[]>();
  vi.mocked(invoke).mockImplementation(name => name === "system_player_connect" ? pending.promise : Promise.resolve());
  const player = fakePlayer();
  const { SystemControls } = await import("../src/lib/systemControls");
  const bridge = new SystemControls(player, vi.fn()); bridges.push(bridge);
  await flush(); player.playing = true; player.emit(); pending.resolve([]); await bridge.ready; await flush();
  expect(calls("system_player_sync").at(-1)?.[1]?.snapshot).toMatchObject({ playing: true });
});

it("serializes state updates and coalesces changes during a slow native update", async () => {
  const { player } = await connect(); const pending = deferred<void>();
  vi.mocked(invoke).mockImplementationOnce(() => pending.promise);
  player.playing = true; player.emit(); await flush();
  player.loading = true; player.emit(); player.loading = false; player.playing = false; player.emit(); await flush();
  expect(calls("system_player_sync")).toHaveLength(1);
  pending.resolve(); await flush();
  expect(calls("system_player_sync")).toHaveLength(2);
  expect(calls("system_player_sync")[1][1]?.snapshot).toMatchObject({ playing: false, loading: false });
});

it("keeps a late unlisten from surviving unmount before registration completes", async () => {
  const registration = deferred<() => void>(); const unlisten = vi.fn();
  vi.mocked(listen).mockReturnValueOnce(registration.promise);
  const { SystemControls } = await import("../src/lib/systemControls"); const player = fakePlayer();
  const bridge = new SystemControls(player, vi.fn()); bridges.push(bridge); bridge.dispose();
  registration.resolve(unlisten); await bridge.ready; await flush();
  expect(unlisten).toHaveBeenCalledTimes(1); expect(player.subscribers.size).toBe(0);
  expect(calls("system_player_connect")).toHaveLength(0);
});

it("disconnects an in-flight old connect before connecting a replacement", async () => {
  const pending = deferred<string[]>();
  vi.mocked(invoke).mockImplementationOnce(() => pending.promise);
  const { SystemControls } = await import("../src/lib/systemControls"); const player = fakePlayer();
  const old = new SystemControls(player, vi.fn()); bridges.push(old); await flush();
  const next = new SystemControls(player, vi.fn()); bridges.push(next); await flush();
  expect(calls("system_player_connect")).toHaveLength(1);
  pending.resolve([]); await next.ready; await flush();
  expect(vi.mocked(invoke).mock.calls.map(call => call[0])).toEqual(["system_player_connect", "system_player_disconnect", "system_player_connect", "system_media_metadata"]);
  old.dispose(); send(next, "toggle"); send(old, "toggle");
  expect(player.toggle).toHaveBeenCalledTimes(1); expect(listeners.size).toBe(1);
});

it("cleans listeners on initialization rejection and reports the failure", async () => {
  vi.mocked(invoke).mockRejectedValueOnce(new Error("native unavailable"));
  const { player, onError } = await connect(); await flush();
  expect(onError).toHaveBeenCalledWith(expect.stringContaining("native unavailable"));
  expect(listeners.size).toBe(0); expect(player.subscribers.size).toBe(0);
});

it("reports media-key conflicts and retains working controls", async () => {
  vi.mocked(invoke).mockResolvedValueOnce(["MediaPlayPause 注册失败"]);
  const { bridge, player, onError } = await connect();
  expect(onError).toHaveBeenCalledWith("MediaPlayPause 注册失败");
  send(bridge, "next"); expect(player.next).toHaveBeenCalledTimes(1);
});

it("reports sync failure and retries the actual state on the next notification", async () => {
  const { player, onError } = await connect();
  vi.mocked(invoke).mockRejectedValueOnce(new Error("menu update failed"));
  player.playing = true; player.emit(); await flush();
  expect(onError).toHaveBeenCalledWith(expect.stringContaining("menu update failed"));
  player.emit(); await flush();
  expect(calls("system_player_sync")).toHaveLength(2);
  expect(calls("system_player_sync")[1][1]?.snapshot).toMatchObject({ playing: true });
});

it("survives module replacement without old events reaching the new player", async () => {
  const first = await connect(); const late = [...listeners][0];
  vi.resetModules(); const second = await connect();
  late({ payload: { session: first.bridge.session, sequence: 1, action: "next" } });
  first.bridge.dispose(); send(second.bridge, "previous");
  expect(first.player.next).not.toHaveBeenCalled(); expect(second.player.prev).toHaveBeenCalledTimes(1);
  expect(listeners.size).toBe(1);
});

it("controls the real singleton and resumes the same buffer at the same position", async () => {
  const { player } = await import("../src/lib/player");
  await player.setQueue([song("a"), song("b")], 0); player.seek(42);
  const audio = player.audio;
  const { SystemControls } = await import("../src/lib/systemControls"); const bridge = new SystemControls(player, vi.fn()); bridges.push(bridge);
  await bridge.ready; send(bridge, "toggle", 1); await flush();
  expect(player.playing).toBe(false); expect(audio.currentTime).toBe(42);
  expect(calls("system_player_sync").at(-1)?.[1]?.snapshot).toMatchObject({ playing: false });
  send(bridge, "toggle", 2); await flush();
  expect(player.playing).toBe(true); expect(audio.src).toBe("blob:a"); expect(audio.currentTime).toBe(42);
  send(bridge, "next", 3); await flush(); expect(player.song?.id).toBe("b");
  send(bridge, "previous", 4); await flush(); expect(player.song?.id).toBe("a");
  expect(player.audio).toBe(audio); expect(AudioStub.instances).toHaveLength(1);
  bridge.dispose(); expect(player.playing).toBe(true);
});

it("cancels real loading and rejects a late URL after a system pause", async () => {
  const pending = deferred<string>();
  vi.mocked(invoke).mockImplementation(name => name === "music_play_url" ? pending.promise : Promise.resolve(name === "system_player_connect" ? [] : ""));
  const { player } = await import("../src/lib/player");
  const { SystemControls } = await import("../src/lib/systemControls"); const bridge = new SystemControls(player, vi.fn()); bridges.push(bridge); await bridge.ready;
  const loading = player.setQueue([{ ...song("online"), source: "netease", localUrl: undefined }], 0); await flush();
  expect(player.loading).toBe(true); send(bridge, "toggle"); pending.resolve("https://late/audio"); await loading; await flush();
  expect(player.loading).toBe(false); expect(player.playing).toBe(false); expect(player.audio.src).toBe("");
});

it("publishes a real play rejection without claiming that playback started", async () => {
  const { player } = await import("../src/lib/player");
  (player.audio as unknown as AudioStub).play.mockRejectedValueOnce(new Error("blocked"));
  const { SystemControls } = await import("../src/lib/systemControls"); const bridge = new SystemControls(player, vi.fn()); bridges.push(bridge); await bridge.ready;
  await player.setQueue([song("a")], 0); await flush();
  expect(player.playing).toBe(false); expect(player.error).toContain("blocked");
  expect(calls("system_player_sync").at(-1)?.[1]?.snapshot).toMatchObject({ playing: false, loading: false });
});

it("StrictMode leaves one listener and one Audio, then cleans only the bridge", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  const { useSystemControls } = await import("../src/hooks/useSystemControls");
  const { player } = await import("../src/lib/player");
  const { unmount } = renderHook(() => useSystemControls(vi.fn()), { wrapper: StrictMode }); await act(flush);
  expect(listeners.size).toBe(1); expect(AudioStub.instances).toHaveLength(1);
  await act(async () => { await player.setQueue([song("a")], 0); });
  const audio = player.audio; unmount(); await flush();
  expect(listeners.size).toBe(0); expect(player.audio).toBe(audio); expect(player.playing).toBe(true);
});

it("skips native bridging in a browser preview", async () => {
  const { useSystemControls } = await import("../src/hooks/useSystemControls");
  renderHook(() => useSystemControls(vi.fn())); await flush();
  expect(listen).not.toHaveBeenCalled(); expect(calls("system_player_connect")).toHaveLength(0);
});

it("publishes title changes without progress traffic and keeps local asset paths out of SMTC", async () => {
  const { player, bridge } = await connect();
  const initial = calls("system_media_metadata").length;
  player.emit(); await flush(); expect(calls("system_media_metadata")).toHaveLength(initial);
  player.song = { ...player.song, name: "edited", pic: "http://asset.localhost/private.png" }; player.emit(); await flush();
  expect(calls("system_media_metadata").at(-1)?.[1]).toMatchObject({ session: bridge.session, metadata: { source: "local", title: "edited", coverUrl: null } });
});

it("SMTC play and pause commands do not toggle an already matching playback state", async () => {
  const { player, bridge } = await connect();
  send(bridge, "pause", 1); expect(player.toggle).not.toHaveBeenCalled();
  send(bridge, "play", 2); expect(player.toggle).toHaveBeenCalledTimes(1);
  player.playing = true; send(bridge, "play", 3); expect(player.toggle).toHaveBeenCalledTimes(1);
  send(bridge, "pause", 4); expect(player.toggle).toHaveBeenCalledTimes(2);
  send(bridge, "pause", 4); expect(player.toggle).toHaveBeenCalledTimes(2);
});

it('clears empty metadata and keeps native metadata failures out of UI without retry flooding',async()=>{
 const {player,onError}=await connect();
 vi.mocked(invoke).mockImplementation(async name=>{if(name==='system_media_metadata')throw Error('native unavailable');return '';});
 player.song={...player.song,source:'lx',id:'plugin',name:'test',pic:'https://untrusted.example/cover'};
 player.emit();await flush();
 expect(calls('system_media_metadata').at(-1)?.[1]).toMatchObject({metadata:{source:'lx',coverUrl:null}});
 const count=calls('system_media_metadata').length;
 player.emit();await flush();expect(calls('system_media_metadata')).toHaveLength(count);
 expect(onError).not.toHaveBeenCalled();
 player.song={...player.song,id:'',name:''};player.emit();await flush();
 expect(calls('system_media_metadata').at(-1)?.[1]).toMatchObject({metadata:null});
});

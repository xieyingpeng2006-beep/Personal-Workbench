import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Song } from "../src/lib/music/types";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
class AudioStub extends EventTarget {
  src=""; currentSrc=""; volume=1; currentTime=0; duration=120; paused=true; ended=false; error=null;
  play=vi.fn(async()=>{this.paused=false;}); pause(){this.paused=true;}
  removeAttribute(name:string){if(name==="src")this.src="";} load(){this.currentTime=0;this.ended=false;}
}
const song=(id:string,source="qqmusic"):Song=>({id,source,name:id,artist:"test",album:"",pic:"",durationMs:120000});
beforeEach(()=>{vi.resetModules();vi.resetAllMocks();vi.stubGlobal("Audio",AudioStub);
  vi.mocked(invoke).mockImplementation((command,args)=>Promise.resolve(command==="music_play_url" ? `http://127.0.0.1:32100/media/${args?.mediaSessionId}` : command==="music_account_status" ? {status:"unconfigured"} : ""));
});
afterEach(async()=>{cleanup();(await import("../src/lib/player")).player.dispose();vi.unstubAllGlobals();});

it("anonymous playback uses an opaque lease and pause/resume preserves Audio, seek and requests",async()=>{
  const {player}=await import("../src/lib/player"); await player.setQueue([song("a")],0);
  const audio=player.audio,src=audio.src; audio.currentTime=31; const count=vi.mocked(invoke).mock.calls.length;
  player.toggle(); await player.toggle();
  expect(player.audio).toBe(audio);expect(audio.src).toBe(src);expect(audio.currentTime).toBe(31);expect(invoke).toHaveBeenCalledTimes(count);
  expect(vi.mocked(invoke).mock.calls.some(([name])=>name==="has_music_cookie")).toBe(false);
  player.clearQueue();expect(invoke).toHaveBeenCalledWith("music_suspend_session",expect.objectContaining({sessionId:expect.any(String)}));
});

it("switching streams suspends the old lease but retains the same-source URL cache",async()=>{
  const {player}=await import("../src/lib/player");await player.setQueue([song("a"),song("b")],0);
  const first=player.audio.src;await player.playAt(1);await player.playAt(0);
  expect(player.audio.src).toBe(first);
  expect(vi.mocked(invoke).mock.calls.filter(([name])=>name==="music_play_url")).toHaveLength(2);
  player.dispose();expect(invoke).toHaveBeenCalledWith("music_release_session",expect.objectContaining({sessionId:expect.any(String)}));
});

it("an online credential commit cannot cancel a local resolve or erase local lyrics",async()=>{
  const {musicService}=await import("../src/lib/music/service"); const {player}=await import("../src/lib/player");
  const adapter=musicService.adapter("local"); let finish!:()=>void;
  const gate=new Promise<void>(yes=>{finish=yes;});
  vi.spyOn(adapter,"resolvePlayback").mockImplementation(async track=>{await gate;return {requestedRef:track.ref,resolvedTrack:track,url:"blob:local"};});
  vi.spyOn(adapter,"lyrics").mockResolvedValue({status:"available",lrc:"[00:00]本地歌词"});
  const pending=player.setQueue([song("local","local")],0);
  await musicService.saveAccount("qqmusic","test-only-cookie"); finish();await pending;
  for(let i=0;i<10;i++)await Promise.resolve();
  expect(player.audio.src).toBe("blob:local");expect(player.error).toBe("");expect(player.lyrics).toContain("本地歌词");
  expect(vi.mocked(invoke).mock.calls.some(([name])=>name==="music_play_url")).toBe(false);
});

it("cached session reopening waits for the previous stream cancellation acknowledgement",async()=>{
  const {player}=await import("../src/lib/player");await player.setQueue([song("a")],0);
  let finish!:()=>void;const suspended=new Promise<void>(yes=>{finish=yes;});
  vi.mocked(invoke).mockImplementation((command,args)=>command==="music_suspend_session" ? suspended : Promise.resolve(command==="music_play_url" ? `http://127.0.0.1:32100/media/${args?.mediaSessionId}` : ""));
  const restart=player.playSong(song("a"),true);
  expect(player.audio.src).toBe("");expect(player.loading).toBe(true);
  finish();await restart;expect(player.audio.src).toContain("/media/");expect(player.loading).toBe(false);
  expect(vi.mocked(invoke).mock.calls.filter(([name])=>name==="music_play_url")).toHaveLength(1);
});

it("exposes stable public error codes while retaining legacy error kinds",async()=>{
  const {musicError}=await import("../src/lib/music/errors");
  for(const [code,kind] of [["NOT_LOGGED_IN","auth_required"],["VIP_REQUIRED","vip_required"],["COPYRIGHT_RESTRICTED","copyright_restricted"],["NETWORK_TIMEOUT","timeout"],["SIGNATURE_INVALID","signature_invalid"],["UNAVAILABLE","unavailable"]]) {
    expect(musicError(`[${code}] 提示`)).toMatchObject({code,kind,message:"提示"});
  }
});

it("a successful account commit cannot coalesce a new resolve with the old credentials",async()=>{
  const {musicService}=await import("../src/lib/music/service");
  const {fromSong}=await import("../src/lib/music/bridge");
  const {RequestScope}=await import("../src/lib/requests");
  const {musicContext}=await import("../src/lib/music/context");
  const scope=new RequestScope(),ctx=musicContext(scope,scope.start()),track=fromSong(song("a"));
  let finish!:(value:string)=>void;
  const oldUrl=new Promise<string>(yes=>{finish=yes;});
  let calls=0;
  vi.mocked(invoke).mockImplementation(command=>command==="music_play_url" ? (++calls===1 ? oldUrl : Promise.resolve("https://fixture.invalid/new")) : Promise.resolve());
  const old=musicService.resolvePlayback(track,ctx);
  const rejected=expect(old).rejects.toThrow();
  await musicService.saveAccount("qqmusic","test-only");
  const fresh=await musicService.resolvePlayback(track,ctx);
  expect(fresh.url).toBe("https://fixture.invalid/new");expect(calls).toBe(2);
  finish("https://fixture.invalid/old");await rejected;
});

it("QQ account input remains isolated and keeps failed full Cookie for retry",async()=>{
  const {MusicPlayer}=await import("../src/components/MusicPlayer"); render(<MusicPlayer open onClose={()=>{}}/>);
  await act(async()=>{});fireEvent.click(screen.getByText("账号"));
  const input=screen.getByPlaceholderText("QQ音乐完整 Cookie（uin / qqmusic_key）") as HTMLInputElement;
  expect(input.type).toBe("password");fireEvent.change(input,{target:{value:"uin=123; qqmusic_key=test-only"}});
  vi.mocked(invoke).mockImplementation(command=>command==="set_music_cookie"?Promise.reject("[NOT_LOGGED_IN] 凭证过期"):Promise.resolve(false));
  await act(async()=>{fireEvent.click(screen.getAllByText("保存")[2]);});
  expect(input.value).toBe("uin=123; qqmusic_key=test-only");expect(screen.getByRole("alert").textContent).toContain("凭证过期");
  expect((screen.getByPlaceholderText("网页版 Cookie 里的 MUSIC_U 值") as HTMLInputElement).value).toBe("");
});

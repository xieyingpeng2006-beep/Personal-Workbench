import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { LyricBinding } from "../src/lib/music/lyricStore";
vi.mock("@tauri-apps/api/core",()=>({invoke:vi.fn()}));
vi.mock("../src/lib/db",()=>({isDbReady:()=>true}));
class AudioStub extends EventTarget {
  src=""; volume=1; currentTime=0; duration=120; paused=true; ended=false; error=null;
  removeAttribute(name:string){if(name==="src")this.src="";}
  load(){this.currentTime=0;}
  play=vi.fn(async()=>{this.paused=false;this.dispatchEvent(new Event("play"));});
  pause(){this.paused=true;this.dispatchEvent(new Event("pause"));}
}
let binding: LyricBinding|null=null;
const song={source:"netease",id:"original",name:"测试歌",artist:"歌手",album:"专辑",pic:"",durationMs:120000};
beforeEach(()=>{
  vi.resetModules(); vi.resetAllMocks(); localStorage.clear(); vi.stubGlobal("Audio",AudioStub); binding=null;
  vi.mocked(invoke).mockImplementation((command,args)=>Promise.resolve(command==="music_play_url" ? "https://media.test/song.mp3"
    : command==="lyric_state" ? {binding,cache:null,generation:0}
    : command==="music_lyric" ? args?.id==="candidate" ? "[00:00]候选歌词\n[00:10]新的第二句" : "[00:00]原歌词\n[00:04]...\n[00:05]\n[00:10]第二句"
    : command==="music_search" ? [{source:"netease",id:"candidate",name:"测试歌",artist:"歌手",album:"匹配专辑",duration_ms:120000}]
    : command==="lyric_pick_lrc" ? "[00:00]导入歌词\n[00:10]导入第二句"
    : command==="lyric_bind" ? (binding=args?.binding as LyricBinding|null,undefined) : false));
});
afterEach(async()=>{cleanup();(await import("../src/lib/player")).player.dispose();vi.useRealTimers();vi.unstubAllGlobals();});
async function setup(){const {player}=await import("../src/lib/player");await player.setQueue([song],0);await vi.waitFor(()=>expect(player.lyrics).toContain("原歌词"));const {MusicLyrics}=await import("../src/components/music/PlayerParts");render(<MusicLyrics full/>);return player;}
it("retains the preceding highlight through interlude markers and seeks zero-time lyrics",async()=>{
  const player=await setup(),audio=player.audio;
  act(()=>player.seek(7));expect(screen.queryByText("...")).toBeNull();expect(screen.getByText("原歌词").classList.contains("on")).toBe(true);
  act(()=>player.seek(11));expect(screen.getByText("第二句").classList.contains("on")).toBe(true);
  fireEvent.click(screen.getByText("原歌词"));expect(audio.currentTime).toBe(0);expect(player.audio).toBe(audio);
});
it("previews and explicitly binds a searched lyric without changing Audio, position, pause or queue",async()=>{
  const player=await setup();act(()=>{player.seek(27);player.toggle();});const audio=player.audio,src=audio.src,queue=player.queue;
  fireEvent.click(screen.getByText("匹配 / 导入歌词"));fireEvent.click(screen.getByText("搜索歌词"));
  fireEvent.click(await screen.findByText("测试歌",{selector:"span"}));await screen.findByText("候选歌词");
  expect(player.lyrics).toContain("原歌词");fireEvent.click(screen.getByText("使用此歌词"));
  await vi.waitFor(()=>expect(player.lyrics).toContain("候选歌词"));
  expect(player.audio).toBe(audio);expect(audio.src).toBe(src);expect(audio.currentTime).toBe(27);expect(audio.paused).toBe(true);expect(player.queue).toBe(queue);
});
it("imports a preview and restores automatic matching without replacing media",async()=>{
  const player=await setup(),audio=player.audio;act(()=>player.seek(18));
  fireEvent.click(screen.getByText("匹配 / 导入歌词"));fireEvent.click(screen.getByText("导入 .lrc"));await screen.findByText("导入歌词");
  fireEvent.click(screen.getByText("使用此歌词"));await vi.waitFor(()=>expect(player.lyrics).toContain("导入歌词"));
  fireEvent.click(screen.getByText("匹配 / 导入歌词"));fireEvent.click(screen.getByText("恢复自动匹配"));
  await vi.waitFor(()=>expect(player.lyrics).toContain("原歌词"));expect(binding).toBeNull();expect(player.audio).toBe(audio);expect(audio.currentTime).toBe(18);
});
it("failed binding keeps the dialog, preview and previous playing lyrics",async()=>{
  const player=await setup();const previous=vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command,args)=>command==="lyric_bind"?Promise.reject("disk full"):previous(command,args));
  fireEvent.click(screen.getByText("匹配 / 导入歌词"));fireEvent.click(screen.getByText("导入 .lrc"));await screen.findByText("导入歌词");fireEvent.click(screen.getByText("使用此歌词"));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent","disk full");expect(screen.getByRole("dialog")).toBeTruthy();expect(player.lyrics).toContain("原歌词");expect(binding).toBeNull();
});
it("a slow save after switching songs cannot refresh or overwrite the new song",async()=>{
  const player=await setup();const previous=vi.mocked(invoke).getMockImplementation()!;let resolve!:()=>void;
  vi.mocked(invoke).mockImplementation((command,args)=>command==="lyric_bind"?new Promise<void>(yes=>{resolve=yes;}):previous(command,args));
  fireEvent.click(screen.getByText("匹配 / 导入歌词"));fireEvent.click(screen.getByText("导入 .lrc"));await screen.findByText("导入歌词");fireEvent.click(screen.getByText("使用此歌词"));
  await act(async()=>{await player.setQueue([{...song,id:"new",name:"新曲"}],0);});await vi.waitFor(()=>expect(player.lyricsLoading).toBe(false));
  const calls=vi.mocked(invoke).mock.calls.filter(([name])=>name==="lyric_state").length;
  await act(async()=>{resolve();});expect(player.song?.id).toBe("new");expect(player.lyrics).toContain("原歌词");
  expect(vi.mocked(invoke).mock.calls.filter(([name])=>name==="lyric_state")).toHaveLength(calls);
});
it("smooth scroll cancels during manual browsing, resumes after 2.5s and cleans animation frames",async()=>{
  const player=await setup();vi.useFakeTimers();
  vi.stubGlobal("matchMedia",()=>({matches:false}));const frames=new Map<number,FrameRequestCallback>();let sequence=0;
  vi.stubGlobal("requestAnimationFrame",(callback:FrameRequestCallback)=>{frames.set(++sequence,callback);return sequence;});
  vi.stubGlobal("cancelAnimationFrame",(id:number)=>{frames.delete(id);});
  const line=screen.getByText("第二句"),box=line.parentElement!;
  Object.defineProperty(line,"offsetTop",{value:240});Object.defineProperty(box,"clientHeight",{value:100});
  act(()=>player.seek(11));expect(frames.size).toBe(1);
  fireEvent.wheel(box);expect(frames.size).toBe(0);box.scrollTop=20;
  act(()=>{vi.advanceTimersByTime(2499);});expect(box.scrollTop).toBe(20);expect(frames.size).toBe(0);
  act(()=>{vi.advanceTimersByTime(1);});expect(frames.size).toBe(1);
  cleanup();expect(frames.size).toBe(0);expect(vi.getTimerCount()).toBe(0);
});
it.each([false,true])("centers within the lyric viewport despite a different offsetParent and follows resized containers (full=%s)",async full=>{
  const player=await setup();cleanup();
  const {MusicLyrics}=await import("../src/components/music/PlayerParts");render(<MusicLyrics full={full}/>);
  vi.stubGlobal("matchMedia",()=>({matches:true}));
  const line=screen.getByText("第二句"),box=line.parentElement!;
  let height=100,changed!:()=>void;const disconnect=vi.fn();
  vi.stubGlobal("ResizeObserver",class{constructor(callback:()=>void){changed=callback;}observe(){}disconnect=disconnect;});
  Object.defineProperty(line,"offsetTop",{value:1240});
  Object.defineProperty(box,"clientHeight",{get:()=>height});Object.defineProperty(box,"scrollHeight",{value:900});
  vi.spyOn(box,"getBoundingClientRect").mockImplementation(()=>({top:300,height} as DOMRect));
  vi.spyOn(line,"getBoundingClientRect").mockImplementation(()=>({top:540-box.scrollTop,height:20} as DOMRect));
  const audio=player.audio,src=audio.src,queue=player.queue;
  act(()=>player.seek(11));expect(box.scrollTop).toBe(200);
  act(()=>{height=200;changed();});expect(box.scrollTop).toBe(150);expect(box.style.getPropertyValue("--lyric-viewport-height")).toBe("200px");
  expect(player.audio).toBe(audio);expect(audio.src).toBe(src);expect(player.queue).toBe(queue);expect(audio.currentTime).toBe(11);
  cleanup();expect(disconnect).toHaveBeenCalled();
});

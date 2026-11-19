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
const lyricRow = (text: string) => screen.getByRole("button", { name: text, exact: true });
it("searching lyrics from the metadata editor does not submit or close the parent form",async()=>{
  const {LibraryMetadataEditor}=await import("../src/components/music/LibraryDialog");
  const save=vi.fn(async()=>{}),close=vi.fn();
  render(<LibraryMetadataEditor track={{id:"local",canonical_path:"C:/music.flac",title:"测试歌",artists:["歌手"],album:null,duration_ms:120000,availability:"available",lyric_path:null}} onSave={save} onClose={close}/>);
  fireEvent.click(screen.getByText("匹配 / 导入歌词"));
  fireEvent.click(screen.getByText("搜索歌词"));
  await screen.findByText("匹配专辑",{exact:false});
  expect(save).not.toHaveBeenCalled();expect(close).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog",{name:"歌曲详细信息"})).toBeTruthy();
});
it("shows untimed embedded lyrics without stage tools or invented seek timestamps",async()=>{
  const player=await setup();
  await act(async()=>{ player.lyrics="内嵌第一行\n内嵌第二行"; player.emit(); });
  expect(screen.getByText(/内嵌第一行/).className).toBe("mp-untimed-lyrics");
  expect(screen.queryByText("♪ 暂无歌词")).toBeNull();
  expect(screen.queryByRole("button",{name:"重新加载歌词"})).toBeNull();
  expect(document.querySelectorAll('[data-line]').length).toBe(0);
});
it("keeps the dragged lyric and its play action available on release without seeking",async()=>{
  class Pointer extends MouseEvent {pointerId:number;constructor(type:string,init:PointerEventInit){super(type,init);this.pointerId=init.pointerId??1;}}
  vi.stubGlobal("PointerEvent",Pointer);vi.stubGlobal("matchMedia",()=>({matches:true}));
  const player=await setup(),audio=player.audio,src=audio.src,queue=player.queue;
  const first=lyricRow("原歌词"),second=lyricRow("第二句"),box=first.parentElement!;
  Object.defineProperties(box,{clientHeight:{value:100},scrollHeight:{value:700}});
  vi.spyOn(box,"getBoundingClientRect").mockReturnValue({top:100,height:100} as DOMRect);
  vi.spyOn(first,"getBoundingClientRect").mockImplementation(()=>({top:240-box.scrollTop,height:20} as DOMRect));
  vi.spyOn(second,"getBoundingClientRect").mockImplementation(()=>({top:440-box.scrollTop,height:20} as DOMRect));
  box.scrollTop=100;fireEvent.pointerDown(first,{pointerId:1,button:0,clientY:300});
  fireEvent.pointerMove(window,{pointerId:1,clientY:150});expect(box.scrollTop).toBe(250);
  expect(screen.getByLabelText("歌词时间预览").textContent).toBe("00:10");
  expect(second.getAttribute("data-preview")).toBe("true");
  act(()=>player.seek(11));expect(box.scrollTop).toBe(250);
  fireEvent.pointerUp(window,{pointerId:1});expect(screen.getByLabelText("歌词时间预览")).toBeTruthy();expect(box.scrollTop).toBe(250);
  fireEvent.click(first,{detail:1});expect(audio.currentTime).toBe(11);
  act(()=>player.toggle());
  fireEvent.click(screen.getByRole("button",{name:"从 00:10 播放：第二句"}));
  await vi.waitFor(()=>expect(audio.paused).toBe(false));
  expect(audio.currentTime).toBe(10);
  expect(screen.queryByLabelText("歌词时间预览")).toBeNull();
  fireEvent.pointerDown(first,{pointerId:2,button:0,clientY:100});fireEvent.pointerUp(window,{pointerId:2});fireEvent.click(first,{detail:1});expect(audio.currentTime).toBe(0);
  expect(player.audio).toBe(audio);expect(audio.src).toBe(src);expect(player.queue).toBe(queue);
});
it("pointer cancellation and focus loss release lyric dragging and unmount removes listeners",async()=>{
  class Pointer extends MouseEvent {pointerId:number;constructor(type:string,init:PointerEventInit){super(type,init);this.pointerId=init.pointerId??1;}}
  vi.stubGlobal("PointerEvent",Pointer);await setup();const first=lyricRow("原歌词"),box=first.parentElement!;
  Object.defineProperties(box,{clientHeight:{value:100},scrollHeight:{value:700}});
  fireEvent.pointerDown(first,{pointerId:1,button:0,clientY:100});
  fireEvent.pointerMove(window,{pointerId:1,clientY:75});expect(screen.getByLabelText("歌词时间预览")).toBeTruthy();
  fireEvent.pointerCancel(window,{pointerId:1});expect(screen.queryByLabelText("歌词时间预览")).toBeNull();
  fireEvent.pointerDown(first,{pointerId:2,button:0,clientY:100});
  fireEvent.pointerMove(window,{pointerId:2,clientY:75});fireEvent(window,new Event("blur"));expect(screen.queryByLabelText("歌词时间预览")).toBeNull();
  const remove=vi.spyOn(window,"removeEventListener");cleanup();expect(remove).toHaveBeenCalledWith("pointermove",expect.any(Function));expect(remove).toHaveBeenCalledWith("pointerup",expect.any(Function));
});
it("retains the preceding highlight through interlude markers and seeks zero-time lyrics",async()=>{
  const player=await setup(),audio=player.audio;
  act(()=>player.seek(7));expect(screen.queryByText("...")).toBeNull();expect(lyricRow("原歌词").classList.contains("on")).toBe(true);
  act(()=>player.seek(11));expect(lyricRow("第二句").classList.contains("on")).toBe(true);
  fireEvent.click(lyricRow("原歌词"));expect(audio.currentTime).toBe(0);expect(player.audio).toBe(audio);
});
it("shows bilingual clauses as two parts of the same timed row and leaves mixed short phrases together", async () => {
  const player = await setup();
  const english = "The evening light falls across the empty station";
  const chinese = "暮色穿过空荡荡的车站";
  const mixed = "你说 love 我说好";
  await act(async () => {
    player.lyrics = `[00:00]${mixed}\n[00:10]${english} ${chinese}`;
    player.seek(12);
    player.emit();
  });
  const row = lyricRow(`${english} ${chinese}`);
  expect(row.getAttribute("aria-current")).toBe("true");
  expect(row.querySelector(".mp-line-text:not(.mp-line-translation)")?.textContent).toBe(english);
  expect(row.querySelector(".mp-line-translation")?.textContent).toBe(chinese);
  expect(lyricRow(mixed).querySelector(".mp-line-translation")).toBeNull();
  fireEvent.click(row);
  expect(player.audio.currentTime).toBe(10);
});
it("previews and explicitly binds a searched lyric without changing Audio, position, pause or queue",async()=>{
  const player=await setup();act(()=>{player.seek(27);player.toggle();});const audio=player.audio,src=audio.src,queue=player.queue;
  await openTools();fireEvent.click(screen.getByText("搜索歌词"));
  fireEvent.click(await screen.findByText("测试歌",{selector:"span"}));await screen.findByText("候选歌词");
  expect(player.lyrics).toContain("原歌词");fireEvent.click(screen.getByText("使用此歌词"));
  await vi.waitFor(()=>expect(player.lyrics).toContain("候选歌词"));
  expect(player.audio).toBe(audio);expect(audio.src).toBe(src);expect(audio.currentTime).toBe(27);expect(audio.paused).toBe(true);expect(player.queue).toBe(queue);
});
it("imports a preview and restores automatic matching without replacing media",async()=>{
  const player=await setup(),audio=player.audio;act(()=>player.seek(18));
  await openTools();fireEvent.click(screen.getByText("导入 .lrc"));await screen.findByText("导入歌词");
  fireEvent.click(screen.getByText("使用此歌词"));await vi.waitFor(()=>expect(player.lyrics).toContain("导入歌词"));
  await openTools();fireEvent.click(screen.getByText("恢复自动匹配"));
  await vi.waitFor(()=>expect(player.lyrics).toContain("原歌词"));expect(binding).toBeNull();expect(player.audio).toBe(audio);expect(audio.currentTime).toBe(18);
});
it("failed binding keeps the dialog, preview and previous playing lyrics",async()=>{
  const player=await setup();const previous=vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command,args)=>command==="lyric_bind"?Promise.reject("disk full"):previous(command,args));
  await openTools();fireEvent.click(screen.getByText("导入 .lrc"));await screen.findByText("导入歌词");fireEvent.click(screen.getByText("使用此歌词"));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent","disk full");expect(screen.getByRole("dialog")).toBeTruthy();expect(player.lyrics).toContain("原歌词");expect(binding).toBeNull();
});
it("a slow save after switching songs cannot refresh or overwrite the new song",async()=>{
  const player=await setup();const previous=vi.mocked(invoke).getMockImplementation()!;let resolve!:()=>void;
  vi.mocked(invoke).mockImplementation((command,args)=>command==="lyric_bind"?new Promise<void>(yes=>{resolve=yes;}):previous(command,args));
  await openTools();fireEvent.click(screen.getByText("导入 .lrc"));await screen.findByText("导入歌词");fireEvent.click(screen.getByText("使用此歌词"));
  await act(async()=>{await player.setQueue([{...song,id:"new",name:"新曲"}],0);});await vi.waitFor(()=>expect(player.lyricsLoading).toBe(false));
  const calls=vi.mocked(invoke).mock.calls.filter(([name])=>name==="lyric_state").length;
  await act(async()=>{resolve();});expect(player.song?.id).toBe("new");expect(player.lyrics).toContain("原歌词");
  expect(vi.mocked(invoke).mock.calls.filter(([name])=>name==="lyric_state")).toHaveLength(calls);
});
it("wheel browsing previews the centered lyric for five seconds before following again",async()=>{
  const player=await setup();vi.useFakeTimers();
  vi.stubGlobal("matchMedia",()=>({matches:false}));const frames=new Map<number,FrameRequestCallback>();let sequence=0;
  vi.stubGlobal("requestAnimationFrame",(callback:FrameRequestCallback)=>{frames.set(++sequence,callback);return sequence;});
  vi.stubGlobal("cancelAnimationFrame",(id:number)=>{frames.delete(id);});
  const line=lyricRow("第二句"),box=line.parentElement!;
  Object.defineProperty(line,"offsetTop",{value:240});Object.defineProperty(box,"clientHeight",{value:100});
  act(()=>player.seek(11));expect(frames.size).toBe(1);
  fireEvent.wheel(box);expect(frames.size).toBe(0);box.scrollTop=20;fireEvent.scroll(box);
  expect(screen.getByLabelText("歌词时间预览")).toBeTruthy();
  act(()=>{vi.advanceTimersByTime(4999);});expect(box.scrollTop).toBe(20);expect(frames.size).toBe(0);
  act(()=>{vi.advanceTimersByTime(1);});expect(frames.size).toBe(1);expect(screen.queryByLabelText("歌词时间预览")).toBeNull();
  cleanup();expect(frames.size).toBe(0);expect(vi.getTimerCount()).toBe(0);
});
it.each([false,true])("centers within the lyric viewport despite a different offsetParent and follows resized containers (full=%s)",async full=>{
  const player=await setup();cleanup();
  const {MusicLyrics}=await import("../src/components/music/PlayerParts");render(<MusicLyrics full={full}/>);
  vi.stubGlobal("matchMedia",()=>({matches:true}));
  const line=lyricRow("第二句"),box=line.parentElement!;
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

it("keeps the original song/artist locations through normal/fullscreen toggles without changing playback",async()=>{
  const {player}=await import("../src/lib/player");await player.setQueue([song],0);
  const {MusicSong}=await import("../src/components/music/PlayerParts");
  player.seek(27);const audio=player.audio,src=audio.src,queue=player.queue,paused=audio.paused;
  const view=render(<MusicSong full/>);
  const copy=view.container.querySelector(".mp-full-copy")!;
  expect(copy.querySelector(".mp-song-name")?.textContent).toBe("测试歌");
  expect(copy.querySelector(".mp-song-artist")?.textContent).toBe("歌手 · 专辑");
  expect(copy.querySelector(".mp-song-artist")!.compareDocumentPosition(copy.querySelector(".mp-lyric-panel")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  view.rerender(<MusicSong full={false}/>);
  expect(view.container.querySelector(".mp-left .mp-song-name")?.textContent).toBe("测试歌");
  expect(view.container.querySelector(".mp-left .mp-song-artist")?.textContent).toBe("歌手 · 专辑");
  view.rerender(<MusicSong full/>);
  expect(view.container.querySelector(".mp-full-copy .mp-song-name")?.textContent).toBe("测试歌");
  expect(player.audio).toBe(audio);expect(audio.src).toBe(src);expect(audio.currentTime).toBe(27);expect(audio.paused).toBe(paused);expect(player.queue).toBe(queue);
});

async function openTools(){const {LyricTools}=await import("../src/components/music/LyricTools");const view=render(<LyricTools song={song} onClose={()=>view.unmount()}/>);}
it("centers and highlights the first future lyric during a long introduction without seeking",async()=>{
 const player=await setup(),audio=player.audio;act(()=>{player.lyrics="[00:40]前奏后的第一句\n[00:50]后一句";player.seek(0);});
 expect(lyricRow("前奏后的第一句").classList.contains("on")).toBe(true);expect(audio.currentTime).toBe(0);
 expect(lyricRow("前奏后的第一句").hasAttribute("aria-current")).toBe(false);
 act(()=>player.seek(51));expect(lyricRow("后一句").classList.contains("on")).toBe(true);
 act(()=>player.seek(5));expect(lyricRow("前奏后的第一句").classList.contains("on")).toBe(true);expect(player.audio).toBe(audio);
});

it("uses the media clock at the exact cue between timeupdate events and seeks to the calibrated time", async () => {
  const { player } = await import("../src/lib/player");
  await player.setQueue([song], 0);
  await vi.waitFor(() => expect(player.lyrics).toContain("第二句"));
  Object.defineProperty(player.audio, "readyState", { value: 4 });
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const frames = new Map<number, FrameRequestCallback>();
  let sequence = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++sequence, callback); return sequence; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const { MusicLyrics } = await import("../src/components/music/PlayerParts");
  render(<MusicLyrics offset={-100} />);
  const advance = (time: number) => act(() => {
    player.audio.currentTime = time;
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach(callback => callback(performance.now()));
  });
  advance(9.89);
  expect(lyricRow("原歌词").getAttribute("aria-current")).toBe("true");
  advance(9.9);
  expect(player.cur).toBe(0);
  expect(lyricRow("第二句").getAttribute("aria-current")).toBe("true");
  act(() => player.toggle());
  expect(frames.size).toBe(0);
  fireEvent.click(lyricRow("第二句"));
  expect(player.audio.currentTime).toBe(9.9);
  expect(player.audio.paused).toBe(true);
});

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { BackgroundProvider, BackgroundSettings, BackgroundSurface, probeBackground, validBackgroundSize, type BackgroundResource } from "../src/components/Backgrounds";
import { readFileSync } from "node:fs";
import { StrictMode } from "react";
vi.mock("@tauri-apps/api/core",()=>({invoke:vi.fn(),isTauri:()=>true}));
const image:BackgroundResource={entry:{path:"C:\\背景\\中文 图片.png",kind:"image",width:640,height:480,bytes:800,modified:1},url:"http://asset.localhost/picture.png",error:null};
let disk:{app:BackgroundResource|null;player:BackgroundResource|null;player_fullscreen:BackgroundResource|null}, images:HTMLImageElement[];
beforeEach(()=>{
  localStorage.clear();
  disk={app:image,player:null,player_fullscreen:null};images=[];
  vi.stubGlobal("Image",function(){const el=document.createElement("img");images.push(el);return el;});
  vi.spyOn(HTMLMediaElement.prototype,"pause").mockImplementation(()=>{});
  vi.spyOn(HTMLMediaElement.prototype,"load").mockImplementation(()=>{});
  vi.spyOn(HTMLMediaElement.prototype,"play").mockResolvedValue();
  Object.defineProperty(document,"hidden",{configurable:true,value:false});
  vi.mocked(invoke).mockImplementation(async(command,args)=>{
    if(command==="backgrounds_read")return {...disk};
    if(command==="backgrounds_pick")return {token:"chooser",entry:image.entry,url:"http://asset.localhost/new.png"};
    if(command==="backgrounds_commit"){const result={...image,url:"http://asset.localhost/new.png"};disk={...disk,[args!.target as string]:result};return result;}
    if(command==="backgrounds_reset")disk={...disk,[args!.target as string]:null};
    return undefined;
  });
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals();vi.resetAllMocks();});
const view=()=>render(<BackgroundProvider><BackgroundSettings/><BackgroundSurface target="app" active/><BackgroundSurface target="player" active/></BackgroundProvider>);
async function decode(width=640,height=480){await vi.waitFor(()=>expect(images.length).toBeGreaterThan(0));const el=images.at(-1)!;Object.defineProperties(el,{naturalWidth:{value:width},naturalHeight:{value:height}});await act(async()=>{fireEvent.load(el);});}
it("commits only decoded chooser tokens and restores independent settings after remount",async()=>{
  const first=view();await vi.waitFor(()=>expect(screen.getByText("选择播放器背景").hasAttribute("disabled")).toBe(false));
  fireEvent.click(screen.getByText("选择播放器背景"));await decode();
  await vi.waitFor(()=>expect(invoke).toHaveBeenCalledWith("backgrounds_commit",{target:"player",token:"chooser",width:640,height:480}));
  expect(disk.app).toBe(image);first.unmount();view();await screen.findAllByText(image.entry.path);
  expect(document.querySelectorAll(".custom-background")).toHaveLength(2);
});
it("chooses and resets only the fullscreen background", async () => {
  disk.player = image;
  view();
  const choose = screen.getByRole("button", { name: "选择全屏播放器背景" });
  await vi.waitFor(() => expect(choose).toHaveProperty("disabled", false));
  fireEvent.click(choose);
  await decode();
  await vi.waitFor(() => expect(disk.player_fullscreen?.url).toContain("new.png"));
  expect(disk.player).toBe(image);
  fireEvent.click(screen.getAllByRole("button", { name: "恢复默认" })[2]);
  expect(screen.getByRole("dialog", { name: "恢复默认全屏播放器背景？" })).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "确认恢复" })));
  expect(disk.player_fullscreen).toBeNull();
  expect(disk.player).toBe(image);
});
it("reapplies history through the decoder and deletes only the selected record", async () => {
  const previous = { ...image.entry, path: "C:\\backgrounds\\previous.png" };
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command,args) => {
    if (command === "backgrounds_read") return { ...disk, history: { app: [image.entry,previous], player: [image.entry] } };
    if (command === "backgrounds_revisit") return { token:"history", entry:previous, url:"http://asset.localhost/previous.png" };
    if (command === "backgrounds_commit") return { entry:previous, url:"http://asset.localhost/previous.png", error:null, history:[previous,image.entry] };
    if (command === "backgrounds_forget") return [image.entry];
    return base(command,args);
  });
  view();
  const details = await screen.findByText("主界面背景历史", { exact:false, selector:"summary" });
  details.parentElement!.setAttribute("open","");
  const row = await screen.findByText("previous.png", {selector:"strong"});
  fireEvent.click(row.closest("li")!.querySelector("button")!);
  expect(invoke).not.toHaveBeenCalledWith("backgrounds_revisit", expect.anything());
  fireEvent.click(screen.getByRole("button", {name:"取消"}));
  expect(invoke).not.toHaveBeenCalledWith("backgrounds_revisit", expect.anything());
  fireEvent.click(row.closest("li")!.querySelector("button")!);
  fireEvent.click(screen.getByRole("button", {name:"确认应用"}));
  await decode();
  await vi.waitFor(() => expect(document.querySelector(".custom-background-app img")?.getAttribute("src")).toContain("previous.png"));
  expect(invoke).toHaveBeenCalledWith("backgrounds_revisit", {target:"app",path:previous.path});
  fireEvent.click(row.closest("li")!.querySelectorAll("button")[1]);
  expect(invoke).not.toHaveBeenCalledWith("backgrounds_forget", expect.anything());
  await act(async () => fireEvent.click(screen.getByRole("button", {name:"确认删除"})));
  expect(invoke).toHaveBeenCalledWith("backgrounds_forget", {target:"app",path:previous.path});
  expect(screen.queryByText("previous.png", {selector:"strong"})).toBeNull();
  expect(document.querySelector(".custom-background-app img")?.getAttribute("src")).toContain("previous.png");
});
it("failed durable save retains the old background and releases the temporary grant",async()=>{
  const base=vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command,args)=>command==="backgrounds_commit"?Promise.reject("disk full"):base(command,args));
  view();await vi.waitFor(()=>expect(screen.getByText("选择主界面背景").hasAttribute("disabled")).toBe(false));
  fireEvent.click(screen.getByText("选择主界面背景"));await decode();
  expect(await screen.findByRole("alert")).toHaveProperty("textContent","disk full");
  expect(document.querySelector(".custom-background-app img")?.getAttribute("src")).toBe(image.url);
  expect(invoke).toHaveBeenCalledWith("backgrounds_discard",{token:"chooser"});
});
it("invalid dimensions never write a path or replace the previous image",async()=>{
  view();await vi.waitFor(()=>expect(screen.getByText("选择主界面背景").hasAttribute("disabled")).toBe(false));
  fireEvent.click(screen.getByText("选择主界面背景"));await decode(9000,9000);
  expect(await screen.findByRole("alert")).toHaveProperty("textContent",expect.stringContaining("超限"));
  expect(vi.mocked(invoke).mock.calls.some(([c])=>c==="backgrounds_commit")).toBe(false);expect(disk.app).toBe(image);
});
it("cancelled picker and failed reset preserve both background choices",async()=>{
  disk.player=image;
  const base=vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((command,args)=>command==="backgrounds_pick"?Promise.resolve(null):command==="backgrounds_reset"&&args?.target==="app"?Promise.reject("reset failed"):base(command,args));
  view();await vi.waitFor(()=>expect(screen.getByText("选择主界面背景").hasAttribute("disabled")).toBe(false));
  await act(async()=>fireEvent.click(screen.getByText("选择主界面背景")));
  expect(vi.mocked(invoke).mock.calls.some(([c])=>c==="backgrounds_commit")).toBe(false);
  const reset = screen.getAllByRole("button",{name:"恢复默认"})[0];
  fireEvent.click(reset);
  expect(screen.getByRole("dialog",{name:"恢复默认主界面背景？"})).toBeTruthy();
  expect(invoke).not.toHaveBeenCalledWith("backgrounds_reset",{target:"app"});
  fireEvent.click(screen.getByRole("button",{name:"取消"}));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(reset);
  expect(invoke).not.toHaveBeenCalledWith("backgrounds_reset",{target:"app"});
  fireEvent.click(reset);
  fireEvent.click(screen.getByRole("button",{name:"确认恢复"}));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent","reset failed");
  expect(invoke).toHaveBeenCalledWith("backgrounds_reset",{target:"app"});
  expect(disk.player).toBe(image);
  fireEvent.click(screen.getAllByRole("button",{name:"恢复默认"})[1]);
  expect(screen.getByRole("dialog",{name:"恢复默认播放器背景？"})).toBeTruthy();
  await act(async()=>fireEvent.click(screen.getByRole("button",{name:"确认恢复"})));
  expect(invoke).toHaveBeenCalledWith("backgrounds_reset",{target:"player"});
  expect(disk.player).toBeNull();
  expect(disk.app).toBe(image);
});
it("reduced motion replaces GIF animation with a static poster instead of leaving a hidden decoder",async()=>{
  vi.stubGlobal("matchMedia",()=>({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
  vi.spyOn(HTMLCanvasElement.prototype,"getContext").mockReturnValue({drawImage:vi.fn()} as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype,"toDataURL").mockReturnValue("data:image/png;base64,poster");
  disk.app={...image,entry:{...image.entry,kind:"gif"},url:"http://asset.localhost/background.gif"};view();
  await vi.waitFor(()=>expect(images).toHaveLength(1));const img=images[0];Object.defineProperties(img,{naturalWidth:{value:640},naturalHeight:{value:480}});
  await act(async()=>{img.onload?.(new Event("load"));});
  expect(document.querySelector(".custom-background-app img")?.getAttribute("src")).toBe("data:image/png;base64,poster");expect(img.hasAttribute("src")).toBe(false);
  expect(document.querySelector(".custom-background-app")?.getAttribute("data-motion")).toBe("paused");
});
it("unmount aborts decoding, discards the token and never commits a late image",async()=>{
  const el=view();await vi.waitFor(()=>expect(screen.getByText("选择主界面背景").hasAttribute("disabled")).toBe(false));
  fireEvent.click(screen.getByText("选择主界面背景"));await vi.waitFor(()=>expect(images).toHaveLength(1));el.unmount();await act(async()=>{});
  fireEvent.load(images[0]);expect(vi.mocked(invoke).mock.calls.some(([c])=>c==="backgrounds_commit")).toBe(false);
  expect(invoke).toHaveBeenCalledWith("backgrounds_discard",{token:"chooser"});expect(images[0].hasAttribute("src")).toBe(false);
});
it("video backgrounds stay muted, pause when hidden or blurred, and release their source on unmount",async()=>{
  disk.app={...image,entry:{...image.entry,kind:"video"},url:"http://asset.localhost/background.mp4"};
  const el=view();await vi.waitFor(()=>expect(document.querySelector("video")).not.toBeNull());
  const video=document.querySelector("video")!;expect(video.muted).toBe(true);expect(video.loop).toBe(true);expect(video.preload).toBe("metadata");
  await vi.waitFor(()=>expect(video.play).toHaveBeenCalled());vi.mocked(video.pause).mockClear();
  fireEvent(window,new Event("blur"));expect(video.pause).toHaveBeenCalled();expect(document.querySelector(".custom-background-app")?.getAttribute("data-motion")).toBe("paused");
  fireEvent(window,new Event("focus"));Object.defineProperty(document,"hidden",{configurable:true,value:true});fireEvent(document,new Event("visibilitychange"));
  expect(document.querySelector(".custom-background-app")?.getAttribute("data-motion")).toBe("paused");el.unmount();expect(video.hasAttribute("src")).toBe(false);expect(video.load).toHaveBeenCalled();
});
it("probe timeout releases temporary video and does not construct Audio",async()=>{
  vi.useFakeTimers();const audio=vi.fn();vi.stubGlobal("Audio",audio);
  const result=probeBackground("http://asset.localhost/slow.mp4","video",new AbortController().signal);
  const failure=expect(result).rejects.toThrow("超时");await vi.advanceTimersByTimeAsync(12000);await failure;
  expect(audio).not.toHaveBeenCalled();expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();expect(vi.getTimerCount()).toBe(0);
});
it("StrictMode restores the video source after replayed cleanup and leaves no second player",async()=>{
  disk.player={...image,entry:{...image.entry,kind:"video"},url:"http://asset.localhost/strict.mp4"};
  const audio=vi.fn();vi.stubGlobal("Audio",audio);
  const el=render(<StrictMode><BackgroundProvider><BackgroundSurface target="player" active/></BackgroundProvider></StrictMode>);
  await vi.waitFor(()=>expect(document.querySelector("video")?.getAttribute("src")).toBe(disk.player!.url));
  expect(document.querySelectorAll("video")).toHaveLength(1);expect(audio).not.toHaveBeenCalled();el.unmount();expect(document.querySelector("video")).toBeNull();
});
it("separates static and dynamic budgets and keeps wallpapers unfiltered and outside player flow",async()=>{
  expect(validBackgroundSize("image",4000,4000)).toBe(true);expect(validBackgroundSize("image",4001,4000)).toBe(false);
  expect(validBackgroundSize("gif",1920,1080)).toBe(true);expect(validBackgroundSize("video",1920,1081)).toBe(false);
  const css=readFileSync("src/styles/personalization.css","utf8");
  expect(css).not.toContain("custom-background-scrim");
  expect(css).toMatch(/\.mp-mask > \.custom-background-player \{ position: absolute; inset: 0; z-index: -1;/);
  const legacy=readFileSync("src/App.css","utf8");
  expect(legacy).not.toMatch(/\.mp-mask\s*>\s*\*[^\{]*\{position:relative/);
  disk.player=image;view();await vi.waitFor(()=>expect(document.querySelectorAll(".custom-background")).toHaveLength(2));
  expect(document.querySelector(".custom-background-scrim")).toBeNull();
  for(const surface of document.querySelectorAll(".custom-background")) expect(surface.children).toHaveLength(1);
});

it("turns background sound off without replacing the moving picture, seeking or loading again",async()=>{
  disk.app={...image,entry:{...image.entry,kind:"video",motion_photo:{offset:100,length:200}},url:"http://asset.localhost/motion.mp4"};
  disk.player={...disk.app,url:"http://asset.localhost/player.mp4"};
  const el=view();await screen.findByRole("switch",{name:"主界面背景声音"});
  const videos=document.querySelectorAll("video"),video=videos[0];video.currentTime=1.25;
  expect(video.muted).toBe(true);expect(videos[1].muted).toBe(true);
  vi.mocked(video.load).mockClear();vi.mocked(video.pause).mockClear();
  fireEvent.click(screen.getByRole("switch",{name:"主界面背景声音"}));
  expect(video.muted).toBe(false);expect(videos[1].muted).toBe(true);
  fireEvent.click(screen.getByRole("switch",{name:"主界面背景声音"}));
  expect(video.muted).toBe(true);expect(document.querySelector("video")).toBe(video);expect(video.currentTime).toBe(1.25);
  expect(video.load).not.toHaveBeenCalled();expect(video.pause).not.toHaveBeenCalled();
  expect(document.querySelector(".custom-background-app")?.getAttribute("data-motion")).toBe("playing");
  fireEvent.click(screen.getByRole("switch",{name:"播放器背景声音"}));
  el.unmount();view();await screen.findByRole("switch",{name:"播放器背景声音"});
  expect((screen.getByRole("switch",{name:"播放器背景声音"}) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole("switch",{name:"主界面背景声音"}) as HTMLInputElement).checked).toBe(false);
});
it("keeps sound preferences on storage failure and continues muted if audible autoplay is blocked",async()=>{
  disk.app={...image,entry:{...image.entry,kind:"video"},url:"http://asset.localhost/motion.mp4"};
  view();const toggle=await screen.findByRole("switch",{name:"主界面背景声音"});
  const storage=vi.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{throw Error("quota");});
  fireEvent.click(toggle);expect((toggle as HTMLInputElement).checked).toBe(false);expect(await screen.findByRole("alert")).toHaveProperty("textContent",expect.stringContaining("保存失败"));
  storage.mockRestore();
  const video=document.querySelector("video")!;
  vi.mocked(video.play).mockRejectedValueOnce(new DOMException("blocked","NotAllowedError")).mockResolvedValue();
  fireEvent.click(toggle);
  await vi.waitFor(()=>expect((toggle as HTMLInputElement).checked).toBe(false));
  expect(video.muted).toBe(true);expect(document.querySelector("video")).toBe(video);
  expect(await screen.findByText(/画面继续静音播放/)).toBeTruthy();
});

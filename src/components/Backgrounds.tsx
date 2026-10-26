import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";

type Target = "app" | "player";
type Kind = "image" | "gif" | "video";
export interface BackgroundEntry { path: string; kind: Kind; width: number; height: number; bytes: number; modified: number; motion_photo?: { offset: number; length: number } }
export interface BackgroundResource { entry: BackgroundEntry; url: string | null; error: string | null }
type Choices = Record<Target, BackgroundResource | null>;
type Selection = { token: string; entry: BackgroundEntry; url: string };
const empty: Choices = { app: null, player: null };
type Sound = Record<Target, boolean>;
const silent: Sound = { app: false, player: false };
const soundKey = "wb_background_sound_v1";
function loadSound(): Sound {
  try { const value = JSON.parse(localStorage.getItem(soundKey) ?? "{}"); return { app: value?.app === true, player: value?.player === true }; } catch { return silent; }
}
const BackgroundContext = createContext({ choices: empty, busy: false, ready: false, error: "", sound: silent,
  playbackErrors: { app: "", player: "" }, setSound: (_target: Target, _enabled: boolean) => {},
  reportPlayback: (_target: Target, _error: string) => {}, choose: async (_target: Target) => {}, reset: async (_target: Target) => {} });
export const useBackgrounds = () => useContext(BackgroundContext);

export function validBackgroundSize(kind: Kind, width: number, height: number) {
  return width > 0 && height > 0 && Number.isInteger(width) && Number.isInteger(height) && (kind === "image"
    ? width <= 8192 && height <= 8192 && width * height <= 16_000_000
    : width <= 1920 && height <= 1920 && width * height <= 2_073_600);
}
/** Decode metadata before committing a chooser token; timeout/disposal frees the temporary media. */
export function probeBackground(url: string, kind: Kind, signal: AbortSignal): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const media = kind === "video" ? document.createElement("video") : new Image();
    const event = kind === "video" ? "loadedmetadata" : "load";
    let finished = false;
    const cleanup = () => {
      clearTimeout(timer); signal.removeEventListener("abort", aborted);
      media.removeEventListener(event, loaded); media.removeEventListener("error", failed);
      media.removeAttribute("src");
      if (media instanceof HTMLVideoElement) {media.pause();media.load();}
    };
    const done = (error?: Error) => {
      if (finished) return; finished = true;
      const width = media instanceof HTMLVideoElement ? media.videoWidth : media.naturalWidth;
      const height = media instanceof HTMLVideoElement ? media.videoHeight : media.naturalHeight;
      cleanup();
      if (error) reject(error);
      else if (!validBackgroundSize(kind, width, height)) reject(Error("背景分辨率超限：静态最多1600万像素，动态最多1920×1080等量像素"));
      else resolve({width,height});
    };
    const loaded = () => done(), failed = () => done(Error("背景解码失败，请选择浏览器支持的图片或H.264 MP4"));
    const aborted = () => done(Error("背景选择已取消"));
    const timer = setTimeout(() => done(Error("读取背景超时，原背景保持不变")), 12000);
    media.addEventListener(event, loaded); media.addEventListener("error", failed); signal.addEventListener("abort", aborted, {once:true});
    if (signal.aborted) {aborted();return;}
    if (media instanceof HTMLVideoElement) {media.muted=true;media.preload="metadata";}
    media.src = url;
  });
}

export function BackgroundProvider({ children }: { children: ReactNode }) {
  const [choices,setChoices] = useState<Choices>(empty), [busy,setBusy] = useState(false), [ready,setReady] = useState(false), [error,setError] = useState("");
  const [sound, updateSound] = useState<Sound>(loadSound), soundRef = useRef(sound);
  const [playbackErrors, setPlaybackErrors] = useState({ app: "", player: "" });
  const setSound = (target: Target, enabled: boolean) => {
    const next = { ...soundRef.current, [target]: enabled };
    try { localStorage.setItem(soundKey, JSON.stringify(next)); soundRef.current = next; updateSound(next); }
    catch { setError("背景声音设置保存失败，原设置已保留"); }
  };
  const reportPlayback = (target: Target, message: string) => setPlaybackErrors(previous => previous[target] === message ? previous : { ...previous, [target]: message });
  const owner = useRef<{ active: boolean; controller: AbortController } | null>(null), guard = useRef(false);
  useEffect(() => {
    const current = {active:true,controller:new AbortController()}; owner.current=current;
    if (isTauri()) void invoke<Choices>("backgrounds_read").then(result => {if(current.active){setChoices(result);setReady(true);}}).catch(cause => {if(current.active)setError(String(cause));});
    return () => {current.active=false;current.controller.abort();};
  }, []);
  const run = async (task: (current: NonNullable<typeof owner.current>) => Promise<void>) => {
    const current=owner.current;if (!current?.active || guard.current || !ready) return;
    guard.current=true;setBusy(true);setError("");
    try {await task(current);} catch(cause) {if(current.active)setError(String(cause));}
    finally {guard.current=false;if(current.active)setBusy(false);}
  };
  const choose = (target: Target) => run(async current => {
    const selected=await invoke<Selection|null>("backgrounds_pick",{target}); if(!selected)return;
    try {
      if (!current.active) return;
      const size=await probeBackground(selected.url,selected.entry.kind,current.controller.signal);
      if (!current.active) return;
      const result=await invoke<BackgroundResource>("backgrounds_commit",{target,token:selected.token,...size});
      if(current.active){setChoices(previous=>({...previous,[target]:result}));reportPlayback(target, "");}
    } finally {await invoke("backgrounds_discard",{token:selected.token});}
  });
  const reset = (target: Target) => run(async current => {
    await invoke("backgrounds_reset",{target});
    if(current.active){setChoices(previous=>({...previous,[target]:null}));reportPlayback(target, "");}
  });
  return <BackgroundContext.Provider value={{choices,busy,ready,error,choose,reset,sound,setSound,playbackErrors,reportPlayback}}>{children}</BackgroundContext.Provider>;
}

function useMotionVisible(active: boolean) {
  const [visible,setVisible]=useState(!document.hidden), [focused,setFocused]=useState(true), [reduced,setReduced]=useState(false);
  useEffect(()=>{
    const media=window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const visibility=()=>setVisible(!document.hidden), focus=()=>setFocused(true), blur=()=>setFocused(false), motion=()=>setReduced(media?.matches??false);
    motion();document.addEventListener("visibilitychange",visibility);window.addEventListener("focus",focus);window.addEventListener("blur",blur);media?.addEventListener?.("change",motion);
    return()=>{document.removeEventListener("visibilitychange",visibility);window.removeEventListener("focus",focus);window.removeEventListener("blur",blur);media?.removeEventListener?.("change",motion);};
  },[]);
  return active && visible && focused && !reduced;
}
export function BackgroundSurface({target,active,pure=false}:{target:Target;active:boolean;pure?:boolean}) {
  const {choices,sound,setSound,reportPlayback}=useBackgrounds(), resource=choices[target];
  const motion=useMotionVisible(active);
  const [failed,setFailed]=useState(""), [poster,setPoster]=useState<{url:string;data:string}|null>(null);
  const url=resource?.url??"",kind=resource?.entry.kind;
  const fail=()=>{setFailed(url);reportPlayback(target,"背景解码失败，请选择兼容的视频；HEVC动态照片需要系统解码支持。");};
  useEffect(()=>setFailed(""),[resource]);
  useEffect(()=>{
    if(kind!=="gif"||!url)return;
    let alive=true;const image=new Image();image.crossOrigin="anonymous";
    image.onload=()=>{
      try {if(!validBackgroundSize("gif",image.naturalWidth,image.naturalHeight))throw Error("size");
        const canvas=document.createElement("canvas");canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
        canvas.getContext("2d")?.drawImage(image,0,0);if(alive)setPoster({url,data:canvas.toDataURL("image/png")});
      }catch{if(alive)setFailed(url);}finally{image.removeAttribute("src");}
    };
    image.onerror=()=>{if(alive)setFailed(url);};image.src=url;
    return()=>{alive=false;image.onload=null;image.onerror=null;image.removeAttribute("src");};
  },[url,kind]);
  if(!url || failed===url)return null;
  return <div className={`custom-background custom-background-${target}${pure?" custom-background-pure":""}`} aria-hidden="true" data-kind={kind} data-motion={motion?"playing":"paused"}>
    {kind==="video"?<BackgroundVideo key={url} url={url} motion={motion} muted={!sound[target]} onError={fail}
      onMutedFallback={()=>{setSound(target,false);reportPlayback(target,"浏览器暂未允许背景声音，画面继续静音播放；可重新开启背景声音。");}}/>
      :kind==="gif"?<img key={`${url}:${motion}`} src={motion?url:poster?.url===url?poster.data:undefined} onError={fail} alt="" />
      :<img key={url} src={url} onError={fail} alt="" decoding="async" />}
  </div>;
}
function BackgroundVideo({url,motion,muted,onError,onMutedFallback}:{url:string;motion:boolean;muted:boolean;onError:()=>void;onMutedFallback:()=>void}) {
  const video=useRef<HTMLVideoElement>(null);
  const callbacks=useRef({onError,onMutedFallback}); callbacks.current={onError,onMutedFallback};
  useEffect(()=>{
    const element=video.current!;
    // StrictMode replays cleanup/setup on the same DOM node.
    element.src=url;
    return()=>{element.pause();element.removeAttribute("src");element.load();};
  },[url]);
  useEffect(()=>{
    const element=video.current!;let active=true;
    element.muted=muted;
    if(motion)void element.play().catch(async()=>{
      if(!active)return;
      if(!muted){
        element.muted=true;
        try {await element.play();if(active)callbacks.current.onMutedFallback();}
        catch {if(active)callbacks.current.onError();}
      }else callbacks.current.onError();
    });else element.pause();
    return()=>{active=false;};
  },[motion,url,muted]);
  return <video ref={video} src={url} muted={muted} loop playsInline preload="metadata" onError={onError} onLoadedMetadata={event=>{const el=event.currentTarget;if(!validBackgroundSize("video",el.videoWidth,el.videoHeight))onError();}}/>;
}
export function BackgroundSettings() {
  const {choices,busy,ready,error,choose,reset,sound,setSound,playbackErrors}=useBackgrounds();
  return <div className="card"><div className="card-h"><h2>个性化背景</h2></div><div className="settings-list">
    <p className="d background-help">主界面与播放器独立保存。支持JPG动态照片、普通JPG/PNG（≤25MiB）、GIF（≤16MiB）与MP4（≤256MiB）。静态最多1600万像素，动态最多1920×1080等量像素。隐藏、失焦或减少动态效果时暂停动态背景；背景声音可独立关闭，关闭声音不停止画面。</p>
    {(["app","player"] as const).map(target=><div className="setting-row" key={target}>
      <div><div className="t">{target==="app"?"主界面背景":"播放器背景"}</div><div className="d background-path" title={choices[target]?.entry.path}>{choices[target]?.entry.path??"使用默认背景"}</div>
        {choices[target]?.error&&<div role="alert" className="mp-error">{choices[target]?.error}，已使用默认背景。</div>}
        {choices[target]?.entry.motion_photo&&<div className="d">已识别动态照片</div>}
        {choices[target]?.entry.kind==="video"&&<label className="background-sound-toggle"><input type="checkbox" role="switch" aria-label={`${target==="app"?"主界面":"播放器"}背景声音`} checked={sound[target]} onChange={event=>setSound(target,event.currentTarget.checked)}/> 背景声音{sound[target]?"已开启":"已关闭"}</label>}
        {playbackErrors[target]&&<div role="status" className="mp-error">{playbackErrors[target]}</div>}</div>
      <div className="background-actions"><button className="btn btn-soft btn-sm" disabled={busy||!ready} onClick={()=>void choose(target)}>选择{target==="app"?"主界面":"播放器"}背景</button><button className="btn btn-ghost btn-sm" disabled={busy||!ready||!choices[target]} onClick={()=>void reset(target)}>恢复默认</button></div>
    </div>)}
    {busy&&<p role="status">正在校验并保存背景…</p>}{error&&<p role="alert" className="mp-error">{error}</p>}
  </div></div>;
}

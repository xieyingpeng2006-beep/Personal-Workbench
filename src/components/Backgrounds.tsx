import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";

type Target = "app" | "player";
type Kind = "image" | "gif" | "video";
export interface BackgroundEntry { path: string; kind: Kind; width: number; height: number; bytes: number; modified: number }
export interface BackgroundResource { entry: BackgroundEntry; url: string | null; error: string | null }
type Choices = Record<Target, BackgroundResource | null>;
type Selection = { token: string; entry: BackgroundEntry; url: string };
const empty: Choices = { app: null, player: null };
const BackgroundContext = createContext({ choices: empty, busy: false, ready: false, error: "", choose: async (_target: Target) => {}, reset: async (_target: Target) => {} });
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
      if(current.active)setChoices(previous=>({...previous,[target]:result}));
    } finally {await invoke("backgrounds_discard",{token:selected.token});}
  });
  const reset = (target: Target) => run(async current => {
    await invoke("backgrounds_reset",{target});
    if(current.active)setChoices(previous=>({...previous,[target]:null}));
  });
  return <BackgroundContext.Provider value={{choices,busy,ready,error,choose,reset}}>{children}</BackgroundContext.Provider>;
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
  const {choices}=useBackgrounds(), resource=choices[target];
  const motion=useMotionVisible(active);
  const [failed,setFailed]=useState(""), [poster,setPoster]=useState<{url:string;data:string}|null>(null);
  const url=resource?.url??"",kind=resource?.entry.kind;
  const fail=()=>setFailed(url);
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
  return <div className={`custom-background custom-background-${target}${pure?" custom-background-pure":""}`} aria-hidden="true" data-motion={motion?"playing":"paused"}>
    {kind==="video"?<BackgroundVideo key={url} url={url} motion={motion} onError={fail}/>
      :kind==="gif"?<img key={`${url}:${motion}`} src={motion?url:poster?.url===url?poster.data:undefined} onError={fail} alt="" />
      :<img key={url} src={url} onError={fail} alt="" decoding="async" />}
  </div>;
}
function BackgroundVideo({url,motion,onError}:{url:string;motion:boolean;onError:()=>void}) {
  const video=useRef<HTMLVideoElement>(null);
  useEffect(()=>{
    const element=video.current!;
    // StrictMode replays cleanup/setup on the same DOM node.
    element.src=url;
    return()=>{element.pause();element.removeAttribute("src");element.load();};
  },[url]);
  useEffect(()=>{
    const element=video.current!;let active=true;
    if(motion)void element.play().catch(()=>{if(active)element.pause();});else element.pause();
    return()=>{active=false;element.pause();};
  },[motion,url]);
  return <video ref={video} src={url} muted loop playsInline preload="metadata" onError={onError} onLoadedMetadata={event=>{const el=event.currentTarget;if(!validBackgroundSize("video",el.videoWidth,el.videoHeight))onError();}}/>;
}
export function BackgroundSettings() {
  const {choices,busy,ready,error,choose,reset}=useBackgrounds();
  return <div className="card"><div className="card-h"><h2>个性化背景</h2></div><div className="settings-list">
    <p className="d background-help">主界面与播放器独立保存。JPG/PNG ≤25MiB、1600万像素；GIF ≤16MiB、MP4 ≤256MiB，动态背景最多1920×1080等量像素。隐藏、失焦或减少动态效果时暂停动态背景；MP4始终静音。</p>
    {(["app","player"] as const).map(target=><div className="setting-row" key={target}>
      <div><div className="t">{target==="app"?"主界面背景":"播放器背景"}</div><div className="d background-path" title={choices[target]?.entry.path}>{choices[target]?.entry.path??"使用默认背景"}</div>
        {choices[target]?.error&&<div role="alert" className="mp-error">{choices[target]?.error}，已使用默认背景。</div>}</div>
      <div className="background-actions"><button className="btn btn-soft btn-sm" disabled={busy||!ready} onClick={()=>void choose(target)}>选择{target==="app"?"主界面":"播放器"}背景</button><button className="btn btn-ghost btn-sm" disabled={busy||!ready||!choices[target]} onClick={()=>void reset(target)}>恢复默认</button></div>
    </div>)}
    {busy&&<p role="status">正在校验并保存背景…</p>}{error&&<p role="alert" className="mp-error">{error}</p>}
  </div></div>;
}

import { useLocale } from "../lib/locale";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ConfirmAction } from "./ConfirmAction";

const targetLabels = { app: "主界面", player: "播放器", player_fullscreen: "全屏播放器" } as const;
const englishTargets = { app: "Workspace", player: "Player", player_fullscreen: "Fullscreen player" } as const;
type Target = keyof typeof targetLabels;
const targets: Target[] = ["app", "player", "player_fullscreen"];
const presets = [
  { id: "curves", name: "双色弧形", english: "Two-tone curves" },
  { id: "original", name: "原色", english: "Original colors" },
] as const;
type Preset = typeof presets[number]["id"];
type DefaultBackgrounds = Record<Target, Preset>;
const presetKey = "wb_default_backgrounds_v1";
const defaultPresets: DefaultBackgrounds = { app: "curves", player: "curves", player_fullscreen: "curves" };
const parsePreset = (value: unknown): Preset => value === "original" ? "original" : "curves";
function loadPresets(): DefaultBackgrounds {
  try {
    const saved = JSON.parse(localStorage.getItem(presetKey) ?? "{}");
    return { app: parsePreset(saved?.app), player: parsePreset(saved?.player), player_fullscreen: parsePreset(saved?.player_fullscreen) };
  } catch { return defaultPresets; }
}
type Kind = "image" | "gif" | "video";
export interface BackgroundEntry { path: string; kind: Kind; width: number; height: number; bytes: number; modified: number; motion_photo?: { offset: number; length: number } }
export interface BackgroundResource { entry: BackgroundEntry; url: string | null; error: string | null }
type Choices = Record<Target, BackgroundResource | null>;
type History = Record<Target, BackgroundEntry[]>;
type SavedBackground = BackgroundResource & { history: BackgroundEntry[] };
type Selection = { token: string; entry: BackgroundEntry; url: string };
const empty: Choices = { app: null, player: null, player_fullscreen: null };
const emptyHistory: History = { app: [], player: [], player_fullscreen: [] };
type Sound = Record<Target, boolean>;
const silent: Sound = { app: false, player: false, player_fullscreen: false };
const noPlaybackErrors: Record<Target, string> = { app: "", player: "", player_fullscreen: "" };
const soundKey = "wb_background_sound_v1";
function loadSound(): Sound {
  try {
    const value = JSON.parse(localStorage.getItem(soundKey) ?? "{}");
    return {
      app: value?.app === true,
      player: value?.player === true,
      player_fullscreen: (value?.player_fullscreen ?? value?.player) === true,
    };
  } catch { return silent; }
}
const BackgroundContext = createContext({ choices: empty, busy: false, ready: false, error: "", sound: silent,
  history: emptyHistory, revisit: async (_target: Target, _path: string) => {}, forget: async (_target: Target, _path: string) => {},
  defaultBackgrounds: defaultPresets, setDefaultBackground: (_target: Target, _preset: Preset) => {},
  playbackErrors: noPlaybackErrors, setSound: (_target: Target, _enabled: boolean) => {},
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
  const [history, setHistory] = useState(emptyHistory);
  const [defaultBackgrounds, setDefaultBackgrounds] = useState(loadPresets);
  useLayoutEffect(() => {
    document.documentElement.dataset.appBackdrop = defaultBackgrounds.app;
    return () => { delete document.documentElement.dataset.appBackdrop; };
  }, [defaultBackgrounds.app]);
  const setDefaultBackground = (target: Target, preset: Preset) => {
    if (defaultBackgrounds[target] === preset) return;
    const next = { ...defaultBackgrounds, [target]: preset };
    try {
      localStorage.setItem(presetKey, JSON.stringify(next));
      setDefaultBackgrounds(next);
      setError("");
    } catch { setError("默认背景设置保存失败"); }
  };
  const [sound, updateSound] = useState<Sound>(loadSound), soundRef = useRef(sound);
  const [playbackErrors, setPlaybackErrors] = useState(noPlaybackErrors);
  const setSound = (target: Target, enabled: boolean) => {
    const next = { ...soundRef.current, [target]: enabled };
    try { localStorage.setItem(soundKey, JSON.stringify(next)); soundRef.current = next; updateSound(next); }
    catch { setError("背景声音设置保存失败，原设置已保留"); }
  };
  const reportPlayback = (target: Target, message: string) => setPlaybackErrors(previous => previous[target] === message ? previous : { ...previous, [target]: message });
  const owner = useRef<{ active: boolean; controller: AbortController } | null>(null), guard = useRef(false);
  useEffect(() => {
    const current = {active:true,controller:new AbortController()}; owner.current=current;
    if (isTauri()) void invoke<Choices & { history: History }>("backgrounds_read").then(result => {
      if (!current.active) return;
      const { history: savedHistory, ...savedChoices } = result;
      setChoices({ ...empty, ...savedChoices });
      setHistory({ ...emptyHistory, ...savedHistory });
      setReady(true);
    }).catch(cause => {if(current.active)setError(String(cause));});
    return () => {current.active=false;current.controller.abort();};
  }, []);
  const run = async (task: (current: NonNullable<typeof owner.current>) => Promise<void>) => {
    const current=owner.current;if (!current?.active || guard.current || !ready) return;
    guard.current=true;setBusy(true);setError("");
    try {await task(current);} catch(cause) {if(current.active)setError(String(cause));}
    finally {guard.current=false;if(current.active)setBusy(false);}
  };
  const apply = (target: Target, selection: () => Promise<Selection | null>) => run(async current => {
    const selected = await selection();
    if (!selected) return;
    try {
      if (!current.active) return;
      const size=await probeBackground(selected.url,selected.entry.kind,current.controller.signal);
      if (!current.active) return;
      const { history: savedHistory, ...resource } = await invoke<SavedBackground>("backgrounds_commit", {target,token:selected.token,...size});
      if (current.active) {
        setChoices(previous => ({ ...previous, [target]: resource }));
        if (savedHistory) setHistory(previous => ({ ...previous, [target]: savedHistory }));
        reportPlayback(target, "");
      }
    } finally {await invoke("backgrounds_discard",{token:selected.token});}
  });
  const choose = (target: Target) => apply(target, () => invoke("backgrounds_pick", { target }));
  const revisit = (target: Target, path: string) => apply(target, () => invoke("backgrounds_revisit", { target, path }));
  const forget = (target: Target, path: string) => run(async current => {
    const entries = await invoke<BackgroundEntry[]>("backgrounds_forget", { target, path });
    if (current.active) setHistory(previous => ({ ...previous, [target]: entries }));
  });
  const reset = (target: Target) => run(async current => {
    await invoke("backgrounds_reset",{target});
    if(current.active){setChoices(previous=>({...previous,[target]:null}));reportPlayback(target, "");}
  });
  return <BackgroundContext.Provider value={{choices,busy,ready,error,choose,reset,sound,setSound,playbackErrors,reportPlayback,defaultBackgrounds,setDefaultBackground,history,revisit,forget}}>{children}</BackgroundContext.Provider>;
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
export function BackgroundSurface({target,active}:{target:Target;active:boolean}) {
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
  const layerClass = target === "app" ? "custom-background-app" : "custom-background-player";
  return <div className={`custom-background ${layerClass}`} aria-hidden="true" data-kind={kind} data-motion={motion?"playing":"paused"}>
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
export function BackgroundSettings({ children }: { children?: ReactNode }) {
  const { t: ui } = useLocale();
  const {choices,busy,ready,error,choose,reset,sound,setSound,playbackErrors,defaultBackgrounds,setDefaultBackground,history,revisit,forget}=useBackgrounds();
  const [presetTarget, setPresetTarget] = useState<Target>("app");
  return <div className="card"><div className="card-h"><h2>{ui("个性化", "Personalization")}</h2></div><div className="settings-list">
    <section className="background-presets setting-row" aria-label={ui("默认背景", "Default background")}>
      <div className="background-presets-heading">
        <div className="t">{ui("默认背景", "Default background")}</div>
        <div className="d">{choices[presetTarget]?.url ? ui("当前使用自定义背景，恢复默认后将应用所选款式。", "The selected style takes effect when you restore the default background.") : ui("选择内置款式，随亮暗主题变化。", "Choose a built-in style that adapts to your theme.")}</div>
      </div>
      <div className="background-preset-targets" role="group" aria-label={ui("默认背景应用位置", "Apply default background to")}>
        {targets.map(target => <button key={target} type="button" aria-pressed={presetTarget === target}
          onClick={() => setPresetTarget(target)}>{ui(targetLabels[target], englishTargets[target])}</button>)}
      </div>
      <div className="background-preset-strip" data-target={presetTarget} role="group" aria-label={ui(targetLabels[presetTarget] + "默认款式", `${englishTargets[presetTarget]} styles`)}>
        {presets.map(({id,name,english}) => <button key={id} type="button" className="background-preset" data-preset={id}
          aria-pressed={defaultBackgrounds[presetTarget] === id} onClick={() => setDefaultBackground(presetTarget,id)}>
          <span className="background-preset-preview" aria-hidden="true" />
          <span>{ui(name, english)}</span>
        </button>)}
      </div>
    </section>
    <p className="d background-help">{ui("主界面、普通播放器和全屏播放器分别设置。支持 JPG 动态照片、JPG/PNG（≤25 MiB）、GIF（≤16 MiB）和 MP4（≤256 MiB）。静态最多 1600 万像素，动态最多 1920×1080 等量像素。窗口隐藏、失焦或启用减少动态效果时暂停动态背景。", "Set separate backgrounds for the workspace, player, and fullscreen player. Supports JPG motion photos, JPG/PNG up to 25 MiB, GIF up to 16 MiB, and MP4 up to 256 MiB. Still images are limited to 16 megapixels and motion backgrounds to the pixel count of 1920×1080. Motion pauses when the window is hidden or loses focus, or when reduced motion is enabled.")}</p>
    {targets.map(target=><div className="background-custom-settings" key={target}>
    <div className="setting-row">
      <div><div className="t">{ui(`${targetLabels[target]}背景`, `${englishTargets[target]} background`)}</div><div className="d background-path" title={choices[target]?.entry.path}>{choices[target]?.entry.path ?? ui("使用默认背景", "Using default background")}</div>
        {choices[target]?.error&&<div role="alert" className="mp-error">{choices[target]?.error}{ui("，已使用默认背景。", ". The default background is active.")}</div>}
        {choices[target]?.entry.motion_photo&&<div className="d">{ui("已识别动态照片", "Motion photo detected")}</div>}
        {choices[target]?.entry.kind==="video"&&<label className="background-sound-toggle"><input type="checkbox" role="switch" aria-label={`${targetLabels[target]}背景声音`} checked={sound[target]} onChange={event=>setSound(target,event.currentTarget.checked)}/> {ui("背景声音", "Background audio")}{sound[target]?ui("已开启", "On"):ui("已关闭", "Off")}</label>}
        {playbackErrors[target]&&<div role="status" className="mp-error">{playbackErrors[target]}</div>}</div>
      <div className="background-actions">
        <button className="btn btn-soft btn-sm" disabled={busy||!ready} onClick={()=>void choose(target)}>{ui(`选择${targetLabels[target]}背景`, `Choose ${englishTargets[target].toLowerCase()} background`)}</button>
        <ConfirmAction className="btn btn-ghost btn-sm" disabled={busy||!ready||!choices[target]}
          title={ui(`恢复默认${targetLabels[target]}背景？`, `Restore default ${englishTargets[target].toLowerCase()} background?`)}
          description={ui("将取消当前自定义背景，恢复为默认背景。", "Restore the default background.")}
          confirmLabel={ui("确认恢复", "Restore background")} onConfirm={()=>void reset(target)}>{ui("恢复默认", "Restore default")}</ConfirmAction>
      </div>
    </div>
    <details className="background-history">
      <summary>{ui(`${targetLabels[target]}背景历史`, `${englishTargets[target]} background history`)} <span>{history[target].length}</span></summary>
      {history[target].length === 0 ? <p>{ui("暂无历史背景", "No previous backgrounds.")}</p> : <ul>
        {history[target].map(entry => {
          const name = entry.path.split(/[\\/]/).pop() || entry.path;
          const current = choices[target]?.entry.path === entry.path && !!choices[target]?.url;
          return <li key={entry.path}>
            <div className="background-history-entry">
              <strong>{name}</strong>{current && <span className="tag tag-soft">{ui("当前使用", "In use")}</span>}
              <div className="background-path" title={entry.path}>{entry.path}</div>
            </div>
            <div className="background-actions">
              <ConfirmAction className="btn btn-soft btn-sm" disabled={busy || !ready || current}
                title={ui("重新应用背景？", "Apply this background again?")} description={`将「${name}」应用到${targetLabels[target]}。`}
                confirmLabel={ui("确认应用", "Apply")} onConfirm={() => void revisit(target, entry.path)}>{ui("重新应用", "Apply again")}</ConfirmAction>
              <ConfirmAction className="btn btn-ghost btn-sm" disabled={busy || !ready}
                title={ui("删除背景历史？", "Remove this background from history?")} description={`从${targetLabels[target]}的历史中删除「${name}」。${current ? "当前背景和原文件会保留。" : "原文件会保留。"}`}
                confirmLabel={ui("确认删除", "Confirm deletion")} onConfirm={() => void forget(target, entry.path)}>{ui("删除记录", "Remove from history")}</ConfirmAction>
            </div>
          </li>;
        })}
      </ul>}
    </details>
    </div>)}
    {busy&&<p role="status">{ui("正在处理背景设置…", "Updating background settings…")}</p>}{error&&<p role="alert" className="mp-error">{error}</p>}
    {children}
  </div></div>;
}

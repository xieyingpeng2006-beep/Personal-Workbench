import { useEffect, useLayoutEffect, useRef, useState, type DOMAttributes } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AgentProfile } from "../lib/agentProfile";
import { petVisual } from "../lib/petModule";
import { petAnim } from "../lib/petCatalog";
import { isMacOS } from "../lib/platform";
import webpDurations from "../lib/petWebpDurations.json";

type PetEvents = Pick<DOMAttributes<HTMLElement>, "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel" | "onContextMenu">;
const idleVideo = petAnim("idle");
const durations: Readonly<Record<string, number>> = webpDurations;

function BuiltInPetAnimation({ src, loop, className, onEnded, events }: {
  src: string; loop: boolean; className: string; onEnded?: () => void; events: PetEvents;
}) {
  const name = src.slice("/whale/anim/".length, -".webm".length);
  const requested = Object.prototype.hasOwnProperty.call(durations, name) ? name : "idle";
  const [ready, setReady] = useState("");
  const [failure, setFailure] = useState<{ request: string; sources: string[] }>();
  const failed = failure?.request === requested ? failure.sources : [];
  const requestFailed = failed.includes(requested);
  const target = !requestFailed ? requested : !failed.includes("idle") ? "idle" : "";
  const visible = ready && !failed.includes(ready) ? ready : "";
  const sources = target && target !== visible ? [visible, target].filter(Boolean) : visible ? [visible] : [];
  const onFinished = useRef(onEnded);
  onFinished.current = onEnded;
  useLayoutEffect(() => { setFailure(undefined); }, [requested]);
  useEffect(() => {
    if (loop || (!requestFailed && ready !== requested)) return;
    const timer = window.setTimeout(() => onFinished.current?.(), requestFailed ? 150 : durations[requested]);
    return () => window.clearTimeout(timer);
  }, [loop, ready, requested, requestFailed]);
  const frame = requested === "ws_think" ? "thinking" : requested === "ws_error" ? "error"
    : requested === "ws_success" ? "success" : "stand";
  return <>
    {!visible && <img {...events} className={`${className} pet-builtin-image`} src={`/whale/${frame}.png`}
      alt="鲸鱼娘" draggable={false}/>}
    {sources.map(source => {
      const pending = source !== visible;
      return <img key={source} {...(pending ? {} : events)} className={className} src={`/whale/anim-webp/${source}.webp`}
        data-pet-pending={pending ? "" : undefined} aria-hidden={pending || undefined}
        alt={pending ? "" : "鲸鱼娘"} draggable={false}
        onLoad={() => { if (source === target) setReady(source); }}
        onError={() => {
          setReady(current => current === source ? "" : current);
          setFailure(current => ({
            request: requested,
            sources: current?.request === requested ? [...current.sources, source] : [source],
          }));
        }}/>;
    })}
  </>;
}

function BuiltInPetVideo({ src, loop, className, onEnded, events }: {
  src: string; loop: boolean; className: string; onEnded?: () => void; events: PetEvents;
}) {
  const [readySrc, setReadySrc] = useState("");
  const [failure, setFailure] = useState<{ request: string; sources: string[]; retried: boolean }>();
  const currentFailure = failure?.request === src ? failure : undefined;
  const failed = currentFailure?.sources ?? [];
  const target = !failed.includes(src) ? src : !failed.includes(idleVideo) ? idleVideo : "";
  // Keep the decoded video mounted until its replacement has a drawable frame.
  const visible = readySrc && !failed.includes(readySrc) ? readySrc : target;
  const sources = target && target !== visible ? [visible, target] : visible ? [visible] : [];
  const retried = currentFailure?.retried;

  useLayoutEffect(() => { setFailure(undefined); }, [src]);
  useEffect(() => {
    if (target || retried) return;
    const timer = window.setTimeout(() => {
      setFailure(current => current?.request === src
        ? { ...current, sources: current.sources.filter(source => source !== idleVideo), retried: true }
        : current);
    }, 750);
    return () => window.clearTimeout(timer);
  }, [src, target, retried]);

  if (!sources.length) return <span {...events} className={className} role="img" aria-label="桌宠动画暂不可用" />;
  return sources.map(source => {
    const pending = source !== visible;
    const active = source === target;
    const ready = () => { if (active) setReadySrc(source); };
    return <video key={source} {...(pending ? {} : events)} src={source} className={className}
      data-pet-pending={pending ? "" : undefined} aria-hidden={pending || undefined}
      autoPlay muted playsInline loop={active && source === src ? loop : source === idleVideo}
      onLoadedData={ready} onPlaying={ready}
      onEnded={active && source === src ? onEnded : undefined}
      onError={() => {
        setReadySrc(current => current === source ? "" : current);
        setFailure(current => current?.request === src
          ? { ...current, sources: [...current.sources, source] }
          : { request: src, sources: [source], retried: false });
        if (active && source === src && !loop) onEnded?.();
      }}
      draggable={false} />;
  });
}

export function PetVisual({profile,action="idle",loop=true,className="",onEnded,...events}: {
  profile?:AgentProfile; action?:string; loop?:boolean; className?:string; onEnded?:()=>void;
} & PetEvents) {
  const visual=petVisual(profile,action);
  const [loaded,setLoaded]=useState({id:"",url:""});
  const [failed,setFailed]=useState("");
  const key=visual.asset?.id??visual.src;
  useEffect(()=>{
    const asset=visual.asset;if(!asset)return;
    let active=true,url="";
    void invoke<string>("agent_file_read",{id:asset.id}).then(base64=>{
      if(!active)return;
      const raw=atob(base64);if(raw.length!==asset.bytes)throw Error("素材大小不匹配");
      url=URL.createObjectURL(new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))],{type:asset.mime}));
      setLoaded({id:asset.id,url});setFailed("");
    }).catch(()=>{if(active)setFailed(asset.id);});
    return ()=>{active=false;if(url)URL.revokeObjectURL(url);};
  },[visual.asset?.id,visual.asset?.mime,visual.asset?.bytes]);
  if (!visual.custom) {
    // WKWebView can decode VP9 without preserving the alpha channel of WebM.
    return isMacOS()
      ? <BuiltInPetAnimation src={visual.src} className={className} loop={loop} onEnded={onEnded} events={events} />
      : <BuiltInPetVideo src={visual.src} className={className} loop={loop} onEnded={onEnded} events={events} />;
  }
  const src=visual.asset ? loaded.id===key ? loaded.url : "" : visual.src;
  const classes=`${className} pet-custom-visual`;
  if(failed===key) return <span {...events} className={`${classes} pet-media-placeholder`} role="img" aria-label="桌宠素材无法加载，请在设置中更换">形象暂不可用</span>;
  if(!src)return <span {...events} className={`${classes} pet-media-placeholder`} role="img" aria-label="正在加载桌宠素材"/>;
  return visual.video ? <video {...events} key={src} src={src} className={classes} autoPlay muted playsInline loop={loop} onEnded={onEnded} onError={()=>setFailed(key)} draggable={false}/>
    : <img {...events} src={src} className={classes} alt={profile?.name??"鲸鱼娘"} onError={()=>setFailed(key)} draggable={false}/>;
}

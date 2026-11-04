import { useEffect, useState, type DOMAttributes } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AgentProfile } from "../lib/agentProfile";
import { petVisual } from "../lib/petModule";

export function PetVisual({profile,action="idle",loop=true,className="",onEnded,...events}: {
  profile?:AgentProfile; action?:string; loop?:boolean; className?:string; onEnded?:()=>void;
} & Pick<DOMAttributes<HTMLElement>,"onPointerDown"|"onPointerMove"|"onPointerUp"|"onPointerCancel"|"onContextMenu">) {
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
  const src=visual.asset ? loaded.id===key ? loaded.url : "" : visual.src;
  const classes=`${className}${visual.custom ? " pet-custom-visual" : ""}`;
  if(failed===key) return visual.custom ? <span {...events} className={`${classes} pet-media-placeholder`} role="img" aria-label="桌宠素材无法加载，请在设置中更换">形象暂不可用</span> : <img {...events} src="/whale/stand.png" className={`${classes} fallback`} alt={profile?.name??"鲸鱼娘"} draggable={false}/>;
  if(!src)return <span {...events} className={`${classes} pet-media-placeholder`} role="img" aria-label="正在加载桌宠素材"/>;
  return visual.video ? <video {...events} key={src} src={src} className={classes} autoPlay muted playsInline loop={loop} onEnded={onEnded} onError={()=>setFailed(key)} draggable={false}/>
    : <img {...events} src={src} className={classes} alt={profile?.name??"鲸鱼娘"} onError={()=>setFailed(key)} draggable={false}/>;
}

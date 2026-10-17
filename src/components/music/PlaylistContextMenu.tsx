import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LibraryDialog } from "./LibraryDialog";
import { RequestScope, RequestCancelled } from "../../lib/requests";
import { musicContext } from "../../lib/music/context";
import { playlists, type LocalPlaylist } from "../../lib/music/playlists";
import { isDbReady } from "../../lib/db";
import type { Song } from "../../lib/music/types";

export function PlaylistContextMenu() {
  const [menu,setMenu]=useState<{song:Song;x:number;y:number;remove?:()=>void}|null>(null),[song,setSong]=useState<Song|null>(null),[list,setList]=useState<LocalPlaylist[]>([]);
  const [id,setId]=useState(""),[name,setName]=useState(""),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState("");
  const scope=useRef(new RequestScope()),mounted=useRef(false),guard=useRef(false),menuButton=useRef<HTMLButtonElement>(null);
  const menuRef=useRef(menu);menuRef.current=menu;
  useEffect(()=>{mounted.current=true;const context=(event:Event)=>{if(!isDbReady())return;setMenu((event as CustomEvent).detail);};const close=()=>setMenu(null);const key=(event:KeyboardEvent)=>{if(menuRef.current&&event.key==="Escape"){event.preventDefault();event.stopPropagation();close();}};
    window.addEventListener("wb-song-context",context);window.addEventListener("pointerdown",close);window.addEventListener("keydown",key,true);
    return()=>{mounted.current=false;scope.current.cancel();window.removeEventListener("wb-song-context",context);window.removeEventListener("pointerdown",close);window.removeEventListener("keydown",key,true);};},[]);
  useEffect(()=>{if(menu)menuButton.current?.focus();},[menu]);
  const open=async()=>{
    if(!menu)return;setSong(menu.song);setMenu(null);setError("");setId("");setName("");setLoading(true);
    const request=scope.current.start();try{const rows=await playlists.list(musicContext(scope.current,request));if(mounted.current&&scope.current.isCurrent(request))setList(rows);}
    catch(cause){if(mounted.current&&scope.current.isCurrent(request)&&!(cause instanceof RequestCancelled))setError(String(cause));}
    finally{if(mounted.current&&scope.current.isCurrent(request))setLoading(false);}
  };
  const close=()=>{scope.current.cancel();setSong(null);};
  const save=async()=>{
    if(guard.current||!song)return;guard.current=true;setBusy(true);setError("");
    try{const result=await playlists.add(id||null,[song],id?null:name);if(!result.persisted)throw Error("后端未确认添加成功");window.dispatchEvent(new Event("wb-playlists-changed"));if(mounted.current)close();}
    catch(cause){if(mounted.current)setError(String(cause));}finally{guard.current=false;if(mounted.current)setBusy(false);}
  };
  return createPortal(<>{menu&&<div role="menu" className="mp-song-menu" style={{left:Math.max(8,Math.min(menu.x,window.innerWidth-184)),top:Math.max(8,Math.min(menu.y,window.innerHeight-(menu.remove?100:60)))}} onPointerDown={event=>event.stopPropagation()}>
    <button ref={menuButton} role="menuitem" onClick={()=>void open()}>添加到歌单</button>
    {menu.remove && <button role="menuitem" onClick={() => { menu.remove?.(); setMenu(null); }}>从曲库移除</button>}</div>}
    {song&&<LibraryDialog title="添加到歌单" locked={busy} onClose={close}><p>{song.name} · {song.artist}</p>
      <select className="input" aria-label="选择歌单" disabled={busy||loading} value={id} onChange={event=>setId(event.target.value)}><option value="">新建歌单</option>{list.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select>
      {!id&&<input className="input" aria-label="新歌单名称" maxLength={100} value={name} disabled={busy} onChange={event=>setName(event.target.value)}/>}
      {loading&&<p role="status">读取歌单中…</p>}{error&&<div role="alert" className="mp-error">{error}</div>}
      <div className="modal-actions"><button className="btn btn-soft" disabled={busy} onClick={close}>取消</button><button className="btn btn-primary" disabled={busy||loading||(!id&&!name.trim())} onClick={()=>void save()}>添加</button></div>
    </LibraryDialog>}</>,document.body);
}

import type { AgentProfile } from "../lib/agentProfile";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import type { AppState } from "../lib/types";
import { clampPetPosition, getPetPosition, setPetPosition, PET_WIDTH } from "../lib/petPosition";
import { petAction, petVisual } from "../lib/petModule";
import { PetVisual } from "./PetVisual";

import { CLICK_VIDEOS, BASIC_ACTIONS, ACTION_GROUPS, WHISPERS, FESTIVALS, type ActionItem } from '../lib/petCatalog';
export { petAnim, WHISPERS, type ActionItem } from '../lib/petCatalog';

const PET_W = PET_WIDTH;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export type PetVisibility = { showOutsideAgent: boolean; onChange: (showOutsideAgent: boolean) => void };

export function PetOverlay(props: {
  profile?: AgentProfile;
  state: AppState;
  petEvent: { type: "thinking" | "success" | "error"; seq: number } | null;
  onChatFocus: () => void;
  visibility?: PetVisibility;
}) {
  const [pos, setPos] = useState(() => getPetPosition());
  const [dragging, setDragging] = useState(false);
  const [moving, setMoving] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; panel: "main" | "actions" } | null>(null);
  const [bubble, setBubble] = useState<string | null>(null);
  const [video, setVideo] = useState("idle");
  const [loop, setLoop] = useState(true);
  const [flip, setFlip] = useState(false);
  const [squish, setSquish] = useState(false);
  const profileRef = useRef(props.profile); profileRef.current = props.profile;
  const bubbleTimer = useRef<number | null>(null);
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const posRef = useRef(pos);
  posRef.current = pos;
  const loopRef = useRef(loop);
  loopRef.current = loop;

  const showBubble = useCallback((text: string, ms = 10000) => {
    setBubble(text);
    if (bubbleTimer.current) clearTimeout(bubbleTimer.current);
    bubbleTimer.current = window.setTimeout(() => setBubble(null), ms);
  }, []);

  const playLoop = useCallback((key: string) => { const action=petAction(profileRef.current?.pet,key); setLoop(action?.loop??true); setVideo(key); if(action?.line)showBubble(action.line); }, [showBubble]);
  const playOnce = useCallback((key: string) => {
    const action=petAction(profileRef.current?.pet,key);
    setLoop(action?.loop??false);
    setVideo(key);
    if(action?.line)showBubble(action.line);
    setSquish(true);
    window.setTimeout(() => setSquish(false), 500);
  }, [showBubble]);
  const backToIdle = useCallback(() => { setMoving(false); setLoop(true); setVideo("idle"); }, []);
  useEffect(backToIdle,[props.profile?.pet,backToIdle]);
  // Still images have no ended event; non-looping custom responses return to idle.
  useEffect(() => {
    if(loop || petVisual(props.profile,video).video)return;
    const timer=window.setTimeout(backToIdle,6000);
    return ()=>window.clearTimeout(timer);
  },[video,loop,props.profile,backToIdle]);
  useEffect(()=>()=>{if(bubbleTimer.current)clearTimeout(bubbleTimer.current);},[]);

  const savePos = useCallback((x: number, y: number) => {
    setPetPosition({ x, y });
  }, []);
  useEffect(() => {
    const resize = () => { setMoving(false); setPos(getPetPosition()); };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  /* —— 指针交互（FR-03）：拖拽跟手；<6px 判单击 → 点击回应动画 + 台词 —— */
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    setMoving(false);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { sx: e.clientX, sy: e.clientY, ox: posRef.current.x, oy: posRef.current.y, moved: false };
    setDragging(true);
    setLoop(true);
    setVideo("drag");
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const nx = d.ox + (e.clientX - d.sx), ny = d.oy + (e.clientY - d.sy);
    if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 6) d.moved = true;
    if (d.moved) {
      setFlip(e.clientX - d.sx < -12);
      const next = clampPetPosition({ x: nx, y: ny });
      posRef.current = next; setPos(next); savePos(next.x, next.y);
    }
  };
  const onPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    if (d && !d.moved) {
      const v = CLICK_VIDEOS[Math.floor(Math.random() * CLICK_VIDEOS.length)];
      showBubble(WHISPERS[Math.floor(Math.random() * WHISPERS.length)], 6000);
      playOnce(v);
    } else {
      if (d) savePos(posRef.current.x, posRef.current.y);
      backToIdle();
    }
  };
  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setMenu({ x: Math.min(e.clientX, window.innerWidth - 250), y: Math.min(e.clientY, window.innerHeight - 340), panel: "main" });
  };
  const onVideoEnded = () => { if (!loopRef.current) backToIdle(); };

  /* —— 菜单动作 —— */
  const doAction = (it: ActionItem) => {
    const custom=petAction(props.profile?.pet,it.video);
    if(custom?.operation==="chat") {props.onChatFocus();showBubble(custom.line);return;}
    if(custom?.operation==="home") {setMoving(false);setPetPosition(null);setPos(getPetPosition());showBubble(custom.line||"回到原位啦～");return;}
    if(custom?.operation==="flip")setFlip(f=>!f);
    if (!custom && it.video === "move") {
      const nx = clamp(posRef.current.x + (Math.random() * 260 - 130), 8, window.innerWidth - PET_W - 20);
      const ny = clamp(posRef.current.y + (Math.random() * 100 - 50), 64, window.innerHeight - 100);
      setFlip(nx < posRef.current.x);
      setMoving(true);
      setPos({ x: nx, y: ny });
      savePos(nx, ny);
      playLoop(it.video);
      window.setTimeout(backToIdle, 2600);
      showBubble(it.line, 4000);
      return;
    }
    if (!custom && it.video === "turn") setFlip((f) => !f);
    if (it.loop) playLoop(it.video); else playOnce(it.video);
    showBubble(it.line, 6000);
  };
  const fetchBalance = async () => {
    showBubble("余额查询中…", 6000);
    try {
      const b = await invoke<string>("get_balance");
      showBubble(`余额（💰）${b}`);
      playOnce("bal_1");
    } catch (e) {
      showBubble("余额查询失败：" + String(e)); // FR-06：不静默失败
      playOnce("bal_6");
    }
  };
  const festivalToday = () => {
    const d = new Date();
    const key = `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return FESTIVALS[key] || null;
  };

  /* —— 菜单命令分发（PetMenuPanel →） —— */
  const onMenuCommand = (cmd: string, item?: ActionItem) => {
    setMenu(null);
    if (cmd === "balance") fetchBalance();
    else if (cmd === "whisper") {
      showBubble(WHISPERS[Math.floor(Math.random() * WHISPERS.length)]);
      playLoop("ws_whisper");
      window.setTimeout(backToIdle, 4000);
    } else if (cmd === "chat") props.onChatFocus();
    else if (cmd === "home") {
      setMoving(false);
      setPetPosition(null);
      setPos(getPetPosition());
      showBubble("回到原位啦～", 4000);
    } else if (cmd === "item" && item) doAction(item);
  };

  /* —— 工作状态联动（FR-08） —— */
  const lastSeq = useRef(-1);
  useEffect(() => {
    const ev = props.petEvent;
    if (!ev || ev.seq === lastSeq.current) return;
    lastSeq.current = ev.seq;
    if (ev.type === "thinking") { showBubble("让我想想…", 120000); playLoop("ws_think"); }
    else if (ev.type === "success") { showBubble("搞定啦！"); playOnce("ws_success"); }
    else if (ev.type === "error") { showBubble("呜…好像出问题了"); playOnce("ws_error"); }
  }, [props.petEvent, showBubble, playLoop, playOnce]);

  /* —— 启动：节日彩蛋（FR-09 轻量版） —— */
  useEffect(() => {
    if(props.profile?.pet?.autoActions===false)return;
    const f = festivalToday();
    if (f) { showBubble(f.line, 12000); playOnce(f.video); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* —— 开场气泡：让宠物一进页面即显眼 —— */
  useEffect(() => {
    const t = window.setTimeout(() => showBubble("主人，我在这儿～点我或右键有菜单", 6000), 900);
    return () => window.clearTimeout(t);
  }, [showBubble]);

  /* Keep idle actions in place: only explicit drag/menu actions change placement. */
  useEffect(() => {
    if(props.profile?.pet?.autoActions===false)return;
    const pool = ACTION_GROUPS.flatMap((g) => g.items);
    const t = window.setInterval(() => {
      if (dragRef.current || props.petEvent?.type === "thinking") return;
      const custom=props.profile?.pet?.actions.filter(a=>a.trigger==="idle")??[];
      if(custom.length){const it=custom[Math.floor(Math.random()*custom.length)];showBubble(it.line,5000);playOnce(it.id);return;}
      if(props.profile?.pet?.idle || props.profile?.avatar)return;
      const r = Math.random();
      if (r < 0.32) {
        playLoop("move");
        window.setTimeout(backToIdle, 2400);
      } else if (r < 0.62) {
        const it = pool[Math.floor(Math.random() * pool.length)];
        showBubble(it.line, 5000);
        playOnce(it.video);
      }
      // 其余保持待机
    }, 25000);
    return () => window.clearInterval(t);
  }, [playLoop, playOnce, backToIdle, savePos, showBubble, props.profile, props.petEvent]);

  return (
    <div className={"pet-wrap" + (moving ? " moving" : "") + (dragging ? " dragging" : "")} style={{ transform: `translate(${pos.x}px, ${pos.y}px)` }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onContextMenu={onContextMenu}>
      {bubble && props.profile?.pet?.showBubbles!==false && <div className="pet-bubble pet-bubble-live" key={bubble}>{props.profile?.name ? bubble.split("鲸鱼娘").join(props.profile.name) : bubble}</div>}
      <div className="pet-nameplate">{props.profile?.name || "鲸鱼娘"}</div>
      <PetVisual
        profile={props.profile}
        action={video}
        className={"pet-video" + (flip ? " flipped" : "") + (squish ? " pet-squish" : "")}
        loop={loop}
        onEnded={onVideoEnded}
      />
      {menu && createPortal(
        <PetMenuPanel profile={props.profile} x={menu.x} y={menu.y} visibility={props.visibility} onCommand={onMenuCommand} onDismiss={()=>setMenu(null)} />,
        document.body,
      )}
    </div>
  );
}

/* —— 可复用宠物菜单（浮宠 / 欢迎页中心角色共用，Word APP3 需求1） —— */
export function PetMenuPanel(props: { profile?:AgentProfile; x: number; y: number; visibility?: PetVisibility; onCommand: (cmd: string, item?: ActionItem) => void; onDismiss:()=>void }) {
  const { visibility } = props;
  const [panel, setPanel] = useState<"main" | "actions">("main");
  const menuRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const outside=(event:PointerEvent)=>{if(!menuRef.current?.contains(event.target as Node))props.onDismiss();};
    const key=(event:KeyboardEvent)=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();props.onDismiss();}};
    document.addEventListener("pointerdown",outside,true);
    document.addEventListener("keydown",key,true);
    return ()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",key,true);};
  },[props.onDismiss]);
  const custom=props.profile?.pet?.actions??[];
  const groups=props.profile?.pet?.idle||props.profile?.avatar?[]:ACTION_GROUPS;
  const adapt=(it:ActionItem)=>{const action=custom.find(a=>a.id===it.video);return action?{name:action.name,line:action.line,loop:action.loop,video:action.id}:it;};
  return (
    <div ref={menuRef} className="pet-menu" style={{ left: props.x, top: props.y }} onPointerDown={e=>e.stopPropagation()} onPointerUp={e=>e.stopPropagation()} onContextMenu={e=>{e.preventDefault();e.stopPropagation();}} onClick={(e) => e.stopPropagation()}>
      {panel === "main" ? (
        <>
          <button className="pm-item" onClick={() => props.onCommand("balance")}>查看余额</button>
          <button className="pm-item" onClick={() => props.onCommand("whisper")}>碎碎念</button>
          <button className="pm-item" onClick={() => props.onCommand("chat")}>对话</button>
          <button className="pm-item" onClick={() => props.onCommand("home")}>回到初始位置</button>
          {visibility && <button type="button" className="pm-item pm-toggle" aria-pressed={visibility.showOutsideAgent} onClick={() => {
            visibility.onChange(!visibility.showOutsideAgent);
            props.onDismiss();
          }}>
            <span>在非 Agent 页面显示</span>
            <span aria-hidden="true">{visibility.showOutsideAgent ? "开启" : "关闭"}</span>
          </button>}
          <button className="pm-item" onClick={() => setPanel("actions")}>动作 ▸</button>
        </>
      ) : (
        <div className="pet-menu-actions">
          {custom.length>0&&<div><div className="pm-group">自定义动作</div>{custom.map(a=><button className="pm-item" key={a.id} onClick={()=>props.onCommand("item",{name:a.name,line:a.line,video:a.id,loop:a.loop})}>{a.name}</button>)}</div>}
          {BASIC_ACTIONS.filter(it=>!custom.some(a=>a.id===it.video)).map((it) => <button className="pm-item" key={it.name} onClick={() => props.onCommand("item", adapt(it))}>{it.name}</button>)}
          {groups.map((g) => (
            <div key={g.group}>
              <div className="pm-group">{g.group}</div>
              {g.items.filter(it=>!custom.some(a=>a.id===it.video)).map((it) => <button className="pm-item" key={it.name} onClick={() => props.onCommand("item", it)}>{it.name}</button>)}
            </div>
          ))}
          <button className="pm-item pm-back" onClick={() => setPanel("main")}>◂ 返回</button>
        </div>
      )}
    </div>
  );
}

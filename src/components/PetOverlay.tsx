import type { AgentProfile } from "../lib/agentProfile";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import type { AppState } from "../lib/types";

export const petAnim = (k: string) => `/whale/anim/${k}.webm`;

export interface ActionItem { name: string; line: string; video: string; loop?: boolean }

/* —— 右键「动作」清单（对齐设计文档 §4.4，video = 本地 webm 键名） —— */
const CLICK_VIDEOS = ["click_hello", "click_angry", "click_shy"];
const BASIC_ACTIONS: ActionItem[] = [
  { name: "待机", line: "呼…站好啦", video: "idle", loop: true },
  { name: "转向", line: "咦，那边有什么？", video: "turn" },
  { name: "点击回应", line: "哇，被戳到了！", video: "click_hello" },
  { name: "移动", line: "散步散步～", video: "move" },
];
const ACTION_GROUPS: { group: string; items: ActionItem[] }[] = [
  { group: "小动作", items: [
    { name: "悠闲哼歌", line: "啦啦啦～♪", video: "act_hum" },
    { name: "超大伸懒腰", line: "唔啊——伸个懒腰～", video: "act_stretch" },
    { name: "原地敲击桌面互动", line: "哒哒哒，敲什么好呢", video: "act_knock" },
    { name: "原地重力下蹲压缩", line: "蹲一下，Q弹～", video: "act_squat" },
    { name: "哈欠连天", line: "哈啊……好困呀", video: "act_yawn" },
    { name: "原地小憩沉眠", line: "呼……呼……（睡了）", video: "act_sleep", loop: true },
    { name: "女仆屈膝礼仪", line: "主人好，鲸鱼娘随时待命♪", video: "act_bow" },
    { name: "被吓一跳", line: "呜哇！吓死我了！", video: "act_scared" },
    { name: "小幅度原地360度旋转展示", line: "转圈圈～", video: "act_spin" },
    { name: "偷吃零食被抓住", line: "唔、不是故意偷吃的啦！", video: "act_snack" },
    { name: "用鲸鱼尾巴拍打地面", line: "看我的鲸鱼尾！啪嗒！", video: "act_tail" },
    { name: "打瞌睡被惊醒", line: "唔！我没睡！", video: "act_wake" },
    { name: "照镜子", line: "今天的我也很可爱呢", video: "act_mirror" },
    { name: "整体换装试色", line: "换个颜色也不错？", video: "act_hue" },
  ]},
  { group: "玩耍", items: [{ name: "玩魔方", line: "这一面……马上就好！", video: "act_cube" }]},
  { group: "吃什么", items: [
    { name: "吃白饭", line: "白饭最棒了！", video: "eat_rice" },
    { name: "大口吃零食", line: "咔嚓咔嚓～", video: "eat_snack" },
    { name: "吃Token", line: "呜…吃 Token 会长胖的啦", video: "eat_token" },
    { name: "吃早餐", line: "早餐要好好吃哦", video: "eat_breakfast" },
    { name: "吃午餐", line: "午饭时间到！", video: "eat_lunch" },
    { name: "吃晚餐", line: "晚餐想吃红烧肉～", video: "eat_dinner" },
    { name: "吃冰淇淋融化", line: "啊、要化掉了啦！", video: "eat_icecream" },
    { name: "吃大闸蟹", line: "蟹蟹真好吃～", video: "eat_crab" },
    { name: "吃糖葫芦", line: "酸酸甜甜！", video: "eat_tanghulu" },
    { name: "吃长寿面", line: "祝主人长命百岁～", video: "eat_noodle" },
    { name: "吃西瓜", line: "夏天就该吃西瓜！", video: "eat_watermelon" },
  ]},
  { group: "时节", items: [
    { name: "被落叶淹没", line: "秋天的落叶好美呀", video: "fest_leaves" },
    { name: "中秋赏月吃月饼", line: "月饼分你一半～", video: "fest_mooncake" },
    { name: "堆雪人", line: "堆个鲸鱼雪人！", video: "fest_snowman" },
    { name: "放烟花", line: "砰——啪！好漂亮！", video: "fest_firework" },
    { name: "吃粽子", line: "甜粽子还是咸粽子？", video: "fest_zongzi" },
    { name: "吃年糕", line: "年年高升～", video: "fest_niangao" },
    { name: "吃青团", line: "春天味道的青团", video: "fest_qingtuan" },
    { name: "吃腊八粥", line: "暖暖的腊八粥～", video: "fest_laba" },
    { name: "吃重阳糕", line: "重阳节快乐！", video: "fest_chongyang" },
    { name: "收红包", line: "谢谢主人！压岁钱！", video: "fest_redpacket" },
    { name: "写福字", line: "福到了！", video: "fest_fu" },
    { name: "穿针乞巧", line: "七夕快乐～", video: "fest_qiqiao" },
    { name: "舞狮头", line: "咚咚锵！咚咚锵！", video: "fest_lion" },
    { name: "讨糖南瓜灯", line: "不给糖就捣蛋！", video: "fest_pumpkin" },
    { name: "插茱萸赏菊", line: "登高赏菊～", video: "fest_chrysanthemum" },
  ]},
  { group: "工作状态", items: [
    { name: "思考冒泡", line: "让我想想…", video: "ws_think" },
    { name: "伏案点按", line: "正在处理，稍等哦", video: "ws_work" },
    { name: "清点归档", line: "主人样子好乱，哼……我帮你整理啦。", video: "ws_organize" },
    { name: "原地踱步张望", line: "要选哪个呀？", video: "ws_wait" },
    { name: "翻找文书", line: "文件在哪呢……", video: "ws_work" },
    { name: "垂头叹气冒汗", line: "呜…好像出问题了", video: "ws_error" },
  ]},
];
export const WHISPERS = [
  "工作再忙，也要记得喝水哦～",
  "今天的你也很努力呢！",
  "唔…要不要休息一下下？",
  "有烦心事可以跟我说哦～",
  "鲸鱼尾今天也很灵活呢！啪嗒～",
  "数据都存好啦，放心～",
  "摸鱼是被允许的，偷偷的。",
  "主人主人，夸夸我！",
];
const FESTIVALS: Record<string, { line: string; video: string }> = {
  "01-01": { line: "元旦快乐！新的一年也请多关照～", video: "fest_redpacket" },
  "05-01": { line: "劳动节！劳动最光荣～", video: "act_bow" },
  "06-01": { line: "儿童节…我也要零食！", video: "eat_snack" },
  "10-01": { line: "国庆快乐！给祖国妈妈庆生～", video: "fest_firework" },
  "12-25": { line: "圣诞快乐～袜子挂好了吗？", video: "fest_pumpkin" },
};

const POS_KEY = "wb_pet_pos";
const PET_W = 300;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function defaultPos() {
  // 对话框右上角（Word APP1 需求3）
  return { x: Math.max(8, window.innerWidth - PET_W - 28), y: 84 };
}
function loadPos() {
  try {
    const raw = localStorage.getItem(POS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (typeof p.x === "number" && typeof p.y === "number") {
        return { x: clamp(p.x, 8, Math.max(8, window.innerWidth - PET_W - 20)), y: clamp(p.y, 64, Math.max(64, window.innerHeight - 160)) };
      }
    }
  } catch { /* ignore */ }
  return defaultPos();
}

export function PetOverlay(props: {
  profile?: AgentProfile;
  state: AppState;
  petEvent: { type: "thinking" | "success" | "error"; seq: number } | null;
  onChatFocus: () => void;
}) {
  const [pos, setPos] = useState(loadPos);
  const [dragging, setDragging] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; panel: "main" | "actions" } | null>(null);
  const [bubble, setBubble] = useState<string | null>(null);
  const [video, setVideo] = useState("idle");
  const [loop, setLoop] = useState(true);
  const [flip, setFlip] = useState(false);
  const [squish, setSquish] = useState(false);
  const [videoBroken, setVideoBroken] = useState(false);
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

  const playLoop = useCallback((key: string) => { setLoop(true); setVideo(key); }, []);
  const playOnce = useCallback((key: string) => {
    setLoop(false);
    setVideo(key);
    setSquish(true);
    window.setTimeout(() => setSquish(false), 500);
  }, []);
  const backToIdle = useCallback(() => { setLoop(true); setVideo("idle"); }, []);

  const savePos = useCallback((x: number, y: number) => {
    try { localStorage.setItem(POS_KEY, JSON.stringify({ x, y })); } catch { /* ignore */ }
  }, []);

  /* —— 指针交互（FR-03）：拖拽跟手；<6px 判单击 → 点击回应动画 + 台词 —— */
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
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
      setPos({ x: clamp(nx, 8, window.innerWidth - PET_W - 20), y: clamp(ny, 64, window.innerHeight - 100) });
    }
  };
  const onPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    if (d && !d.moved) {
      const v = CLICK_VIDEOS[Math.floor(Math.random() * CLICK_VIDEOS.length)];
      playOnce(v);
      showBubble(WHISPERS[Math.floor(Math.random() * WHISPERS.length)], 6000);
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
    if (it.name === "移动") {
      const nx = clamp(posRef.current.x + (Math.random() * 260 - 130), 8, window.innerWidth - PET_W - 20);
      const ny = clamp(posRef.current.y + (Math.random() * 100 - 50), 64, window.innerHeight - 100);
      setFlip(nx < posRef.current.x);
      setPos({ x: nx, y: ny });
      savePos(nx, ny);
      playLoop(it.video);
      window.setTimeout(backToIdle, 2600);
      showBubble(it.line, 4000);
      return;
    }
    if (it.name === "转向") setFlip((f) => !f);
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
      const d = defaultPos();
      setPos(d); savePos(d.x, d.y);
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
    const f = festivalToday();
    if (f) { showBubble(f.line, 12000); playOnce(f.video); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* —— 开场气泡：让宠物一进页面即显眼 —— */
  useEffect(() => {
    const t = window.setTimeout(() => showBubble("主人，我在这儿～点我或右键有菜单", 6000), 900);
    return () => window.clearTimeout(t);
  }, [showBubble]);

  /* —— 自动动画链（自己动，FR-02）：每 ~25s 随机漫步 / 小动作 / 回待机 —— */
  useEffect(() => {
    const pool = ACTION_GROUPS.flatMap((g) => g.items);
    const t = window.setInterval(() => {
      if (dragRef.current) return;
      const r = Math.random();
      if (r < 0.32) {
        const nx = clamp(posRef.current.x + (Math.random() * 220 - 110), 8, window.innerWidth - PET_W - 20);
        const ny = clamp(posRef.current.y + (Math.random() * 80 - 40), 64, window.innerHeight - 100);
        setFlip(nx < posRef.current.x);
        setPos({ x: nx, y: ny });
        savePos(nx, ny);
        playLoop("move");
        window.setTimeout(backToIdle, 2400);
      } else if (r < 0.62) {
        const it = pool[Math.floor(Math.random() * pool.length)];
        playOnce(it.video);
        showBubble(it.line, 5000);
      }
      // 其余保持待机
    }, 25000);
    return () => window.clearInterval(t);
  }, [playLoop, playOnce, backToIdle, savePos, showBubble]);

  /* —— 点外部关闭菜单 —— */
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const t = window.setTimeout(() => window.addEventListener("click", close), 0);
    return () => { clearTimeout(t); window.removeEventListener("click", close); };
  }, [menu]);

  return (
    <div className={"pet-wrap" + (dragging ? " dragging" : "")} style={{ transform: `translate(${pos.x}px, ${pos.y}px)` }}>
      {bubble && <div className="pet-bubble pet-bubble-live" key={bubble}>{props.profile?.name ? bubble.split("鲸鱼娘").join(props.profile.name) : bubble}</div>}
      <div className="pet-nameplate">{props.profile?.name || "鲸鱼娘"}</div>
      <video
        hidden={!!props.profile?.avatar}
        key={video}
        className={"pet-video" + (flip ? " flipped" : "") + (squish ? " pet-squish" : "") + (videoBroken || props.profile?.avatar ? " hidden" : "")}
        src={petAnim(video)}
        autoPlay
        muted
        playsInline
        loop={loop}
        onEnded={onVideoEnded}
        onError={() => setVideoBroken(true)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onContextMenu={onContextMenu}
        draggable={false}
      />
      {(videoBroken || props.profile?.avatar) && (
        <img
          src={props.profile?.avatar || "/whale/stand.png"}
          className={"pet-video fallback" + (flip ? " flipped" : "") + (squish ? " pet-squish" : "")}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onContextMenu={onContextMenu}
          draggable={false}
          alt={props.profile?.name || "鲸鱼娘"}
        />
      )}
      {menu && createPortal(
        <PetMenuPanel x={menu.x} y={menu.y} onCommand={onMenuCommand} />,
        document.body,
      )}
    </div>
  );
}

/* —— 可复用宠物菜单（浮宠 / 欢迎页中心角色共用，Word APP3 需求1） —— */
export function PetMenuPanel(props: { x: number; y: number; onCommand: (cmd: string, item?: ActionItem) => void }) {
  const [panel, setPanel] = useState<"main" | "actions">("main");
  return (
    <div className="pet-menu" style={{ left: props.x, top: props.y }} onClick={(e) => e.stopPropagation()}>
      {panel === "main" ? (
        <>
          <button className="pm-item" onClick={() => props.onCommand("balance")}>查看余额</button>
          <button className="pm-item" onClick={() => props.onCommand("whisper")}>碎碎念</button>
          <button className="pm-item" onClick={() => props.onCommand("chat")}>对话</button>
          <button className="pm-item" onClick={() => props.onCommand("home")}>回到初始位置</button>
          <button className="pm-item" onClick={() => setPanel("actions")}>动作 ▸</button>
        </>
      ) : (
        <div className="pet-menu-actions">
          {BASIC_ACTIONS.map((it) => <button className="pm-item" key={it.name} onClick={() => props.onCommand("item", it)}>{it.name}</button>)}
          {ACTION_GROUPS.map((g) => (
            <div key={g.group}>
              <div className="pm-group">{g.group}</div>
              {g.items.map((it) => <button className="pm-item" key={it.name} onClick={() => props.onCommand("item", it)}>{it.name}</button>)}
            </div>
          ))}
          <button className="pm-item pm-back" onClick={() => setPanel("main")}>◂ 返回</button>
        </div>
      )}
    </div>
  );
}

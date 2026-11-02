import { useEffect, useRef, useState, type ComponentProps } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { AgentView, type AgentDraft } from "./views/AgentView";

type ChatChannel = "web" | "api";
function savedChannel(key: string): ChatChannel {
  try { return localStorage.getItem(key) === "web" ? "web" : "api"; } catch { return "api"; }
}

function DeepSeekWeb() {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const owner = crypto.randomUUID(); let active = true, timer = 0, last = "";
    // Serialize geometry and cleanup so a late show cannot resurrect a closed panel.
    let queue = Promise.resolve();
    const update = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!active || !host.current) return;
        const el = host.current, r = el.getBoundingClientRect();
        const front = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        const visible = r.width >= 100 && r.height >= 100 && r.top >= 0 && r.left >= 0 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1 && !!front && (front === el || el.contains(front));
        const dpr = window.devicePixelRatio || 1;
        const bounds = { x: Math.round(r.x * dpr), y: Math.round(r.y * dpr), width: Math.floor(r.width * dpr), height: Math.floor(r.height * dpr) };
        const key = visible ? JSON.stringify(bounds) : "hidden";
        if (key === last) return; last = key;
        queue = queue.catch(() => {}).then(async () => {
          if (!active) return;
          try {
            await invoke(visible ? "agent_web_show" : "agent_web_hide", visible ? { owner, bounds } : { owner });
            if (active) setError("");
          } catch (e) { if (active) setError(String(e)); }
        });
      }, 80);
    };
    const resize = new ResizeObserver(update); if (host.current) resize.observe(host.current);
    const mutations = new MutationObserver(update); mutations.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", update); window.addEventListener("scroll", update, true);
    update();
    return () => {
      active = false; window.clearTimeout(timer); resize.disconnect(); mutations.disconnect();
      window.removeEventListener("resize", update); window.removeEventListener("scroll", update, true);
      void queue.catch(() => {}).then(() => invoke("agent_web_hide", {owner})).catch(() => {});
    };
  }, [retry]);
  return <>
    <div className="agent-web-toolbar"><span>DeepSeek 官方网页 · 不使用 API Key</span><button className="btn btn-sm btn-ghost" onClick={() => { void invoke("agent_web_reload").catch(e => setError(String(e))); setRetry(v => v + 1); }}>重新加载</button><button className="btn btn-sm btn-ghost" onClick={() => void openUrl("https://chat.deepseek.com/").catch(e => setError(String(e)))}>浏览器打开</button></div>
    <div className="agent-web-host" ref={host}><div className="agent-web-placeholder">{error ? <><strong>官方网页暂未打开</strong><p>{error}</p></> : <><strong>正在打开 DeepSeek 官方网页</strong><p>请直接在网页内登录、聊天和上传附件。</p></>}</div></div>
    <p className="agent-web-note">网页登录与对话由官网管理；切页保留登录环境。网页未提供 Token 用量接口。待办、记账等请使用本地助手，复杂任务使用 Work。</p>
  </>;
}

export function AgentPanel(props: ComponentProps<typeof AgentView>) {
  const channelKey = props.chatOnly ? "wb_chat_drawer_channel" : "wb_chat_channel";
  const [channel, setChannel] = useState<ChatChannel>(() => savedChannel(channelKey));
  const [mode, setMode] = useState<"chat" | "work">("chat");
  const [local, setLocal] = useState(false);
  const [busy, setBusy] = useState(false);
  const apiDraft = useRef<AgentDraft>({ input: "", attachments: [] });
  const localDraft = useRef<AgentDraft>({ input: "", attachments: [] });
  const workDraft = useRef<AgentDraft>({ input: "", attachments: [] });
  const chooseChannel = (value: ChatChannel) => {
    if (busy) return;
    setChannel(value); setLocal(false);
    try { localStorage.setItem(channelKey, value); } catch { props.showToast("通道已切换，但偏好未能保存"); }
  };
  return <section className="agent-panel">
    <div className="agent-panel-head">
      <div className="agent-mode-switch" role="group" aria-label="Chat / Work 模式"><button className={mode === "chat" ? "active" : ""} aria-pressed={mode === "chat"} disabled={busy} onClick={() => { setMode("chat"); chooseChannel("api"); }}>Chat</button>{!props.chatOnly && <button className={mode === "work" ? "active" : ""} aria-pressed={mode === "work"} disabled={busy} onClick={() => { setMode("work"); setLocal(false); }}>Work</button>}</div>
      <span>{mode === "work" ? "API · 任务与文件" : local ? "本地规则 · 不调用 API" : channel === "web" ? "官网账号 · 网页服务" : "自定义界面 · API 按量计费"}</span>
      {mode === "chat" && channel === "web" && <button className="btn btn-sm btn-soft" disabled={busy} onClick={() => setLocal(v => !v)}>{local ? "返回网页" : "本地助手"}</button>}
    {mode === "chat" && <div className="agent-channel-bar">
      <div className="agent-channel-switch" role="group" aria-label="Chat 通道">
        <button aria-pressed={channel === "web"} disabled={busy} onClick={() => chooseChannel("web")}>官网版</button>
        <button aria-pressed={channel === "api"} disabled={busy} onClick={() => chooseChannel("api")}>自定义版 · API</button>
      </div>
      <span className="agent-channel-info" title="两种通道均需联网；官网与 API 对话分别保存" aria-label="两种通道均需联网；官网与 API 对话分别保存">ⓘ</span>
    </div>}
    </div>
    {busy && <small className="agent-channel-busy" role="status">任务进行中，请先停止或完成确认再切换</small>}
    {mode === "work" ? <AgentView {...props} key="work" embedded localOnly={false} chatOnly={false} workOnly requireApi onBusyChange={setBusy} draftRef={workDraft} />
      : channel === "api" ? <AgentView {...props} key="api" embedded localOnly={false} chatOnly workOnly={false} requireApi onBusyChange={setBusy} draftRef={apiDraft} />
      : local ? <AgentView {...props} key="local" embedded localOnly chatOnly workOnly={false} onBusyChange={setBusy} draftRef={localDraft} /> : <DeepSeekWeb/>}
  </section>;
}

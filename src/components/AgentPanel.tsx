import { useEffect, useRef, useState, type ComponentProps } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { AgentView } from "./views/AgentView";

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
  const [mode, setMode] = useState<"chat" | "work">("chat");
  const [local, setLocal] = useState(false);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const update = () => setBusy(!!root.current?.querySelector('.confirm-card, .agent-avatar.thinking'));
    const observer = new MutationObserver(update); if (root.current) observer.observe(root.current, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return <section className="agent-panel" ref={root}>
    <div className="agent-panel-head">
      <div className="agent-mode-switch" role="group" aria-label="Chat / Work 模式"><button className={mode === "chat" ? "active" : ""} aria-pressed={mode === "chat"} disabled={busy} onClick={() => setMode("chat")}>Chat</button>{!props.chatOnly && <button className={mode === "work" ? "active" : ""} aria-pressed={mode === "work"} disabled={busy} onClick={() => setMode("work")}>Work</button>}</div>
      <span>{mode === "chat" ? "官方网页" : "API · 任务与文件"}</span>
      {mode === "chat" && <button className="btn btn-sm btn-soft" disabled={busy} onClick={() => setLocal(v => !v)}>{local ? "返回网页" : "本地助手"}</button>}
    </div>
    {mode === "chat" ? local ? <AgentView {...props} key="local" embedded localOnly chatOnly workOnly={false} /> : <DeepSeekWeb/> : <AgentView {...props} key="work" embedded chatOnly={false} workOnly />}
  </section>;
}

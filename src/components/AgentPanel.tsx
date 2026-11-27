import { useLocale } from "../lib/locale";
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { AgentView, type AgentDraft } from "./views/AgentView";
import { newSession, type MessageQuote } from "../lib/agentConversation";
import { DeepSeekImportDialog, type DeepSeekLibraryOptions } from "./DeepSeekImportDialog";

type ChatChannel = "web" | "api";
function savedChannel(key: string): ChatChannel {
  try { return localStorage.getItem(key) === "web" ? "web" : "api"; } catch { return "api"; }
}

function useAgentWebHost(kind: "web" | "harness", enabled: boolean, revision: number) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled) return;
    const owner = crypto.randomUUID(); let active = true, timer = 0, last = "";
    // Serialize geometry and cleanup so a late show cannot resurrect a closed panel.
    let queue = Promise.resolve();
    const update = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!active || !host.current) return;
        const el = host.current, r = el.getBoundingClientRect();
        const front = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        const visible = !document.querySelector("dialog:modal") && r.width >= 100 && r.height >= 100 && r.top >= 0 && r.left >= 0 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1 && !!front && (front === el || el.contains(front));
        const dpr = window.devicePixelRatio || 1;
        const bounds = { x: Math.round(r.x * dpr), y: Math.round(r.y * dpr), width: Math.floor(r.width * dpr), height: Math.floor(r.height * dpr) };
        const key = visible ? JSON.stringify(bounds) : "hidden";
        if (key === last) return; last = key;
        queue = queue.catch(() => {}).then(async () => {
          if (!active) return;
          try {
            await invoke(`agent_${kind}_${visible ? "show" : "hide"}`, visible ? { owner, bounds } : { owner });
            if (active) setError("");
          } catch (e) { if (active) setError(String(e)); }
        });
      }, 80);
    };
    const resize = new ResizeObserver(update); if (host.current) resize.observe(host.current);
    const mutations = new MutationObserver(update); mutations.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open", "hidden"] });
    window.addEventListener("resize", update); window.addEventListener("scroll", update, true);
    update();
    return () => {
      active = false; window.clearTimeout(timer); resize.disconnect(); mutations.disconnect();
      window.removeEventListener("resize", update); window.removeEventListener("scroll", update, true);
      void queue.catch(() => {}).then(() => invoke(`agent_${kind}_hide`, {owner})).catch(() => {});
    };
  }, [kind, enabled, revision]);
  return { host, error, setError };
}

function DeepSeekWeb() {
  const { t: ui } = useLocale();
  const [retry, setRetry] = useState(0);
  const { host, error, setError } = useAgentWebHost("web", true, retry);
  return <>
    <div className="agent-web-toolbar"><span>{ui("DeepSeek 官方网页 · 不使用 API Key", "DeepSeek website · No API key required")}</span><button className="btn btn-sm btn-ghost" onClick={() => { void invoke("agent_web_reload").catch(e => setError(String(e))); setRetry(v => v + 1); }}>{ui("重新加载", "Reload")}</button><button className="btn btn-sm btn-ghost" onClick={() => void openUrl("https://chat.deepseek.com/").catch(e => setError(String(e)))}>{ui("浏览器打开", "Open in browser")}</button></div>
    <div className="agent-web-host" ref={host}><div className="agent-web-placeholder">{error ? <><strong>{ui("官方网页暂未打开", "Official site is unavailable")}</strong><p>{error}</p></> : <><strong>{ui("正在打开 DeepSeek 官方网页", "Opening the DeepSeek website")}</strong><p>{ui("请直接在网页内登录、聊天和上传附件。", "Sign in, chat, and upload attachments on the website.")}</p></>}</div></div>
    <p className="agent-web-note">{ui("网页登录与对话由官网管理；切页保留登录环境。网页未提供 Token 用量接口。待办、记账可使用自定义版会话工具中的本地助手。", "The website manages sign-in and chat. Switching views keeps the sign-in session. Use Workspace Chat for tasks and expenses.")}</p>
  </>;
}

function DeepSeekHarness() {
  const { t: ui } = useLocale();
  const [ready, setReady] = useState(false);
  const [starting, setStarting] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [revision, setRevision] = useState(0);
  const [startupError, setStartupError] = useState("");
  const { host, error } = useAgentWebHost("harness", ready, revision);
  const lock = useRef(false);
  useEffect(() => {
    let active = true, checking = false;
    const check = async () => {
      if (checking || lock.current) return;
      checking = true;
      try {
        const status = await invoke<{ running: boolean; installed: boolean }>("agent_harness_status");
        if (active && !lock.current && status) { setReady(status.running); setInstalled(status.installed); }
      } catch (reason) {
        if (active && !lock.current) setStartupError(String(reason));
      } finally { checking = false; }
    };
    void check();
    const interval = window.setInterval(check, 5000);
    return () => { active = false; window.clearInterval(interval); };
  }, []);
  const start = async () => {
    if (lock.current) return;
    lock.current = true; setStarting(true); setStartupError("");
    try {
      await invoke("agent_harness_start");
      setInstalled(true); setReady(true); setRevision(value => value + 1);
    } catch (reason) { setStartupError(String(reason)); }
    finally { lock.current = false; setStarting(false); }
  };
  return <>
    <div className="agent-web-toolbar">
      <span>{ui("DeepSeek Harness · 官方预览版", "DeepSeek Harness · Official preview")}</span>
      {ready && <button type="button" className="btn btn-sm btn-ghost" onClick={() => void invoke("agent_harness_open_browser").catch(e => setStartupError(String(e)))}>{ui("浏览器打开", "Open in browser")}</button>}
    </div>
    <div className="agent-web-host" ref={host}>
      <div className="agent-web-placeholder">
        <strong>{starting ? ui("正在准备 DeepSeek Harness", "Preparing DeepSeek Harness") : ready ? ui("正在打开 Harness 官方界面", "Opening Harness") : "DeepSeek Harness"}</strong>
        {starting ? <p role="status">{ui("首次安装可能需要几分钟。可以先切回自定义版。", "The first setup can take a few minutes. You can return to Workspace Chat while it runs.")}</p> : !ready && <p>{ui("使用 Node.js 24.9 或更新版本在本机运行官方界面。", "Run the official interface locally with Node.js 24.9 or later.")}</p>}
        {(startupError || error) && <p role="alert">{startupError || error}</p>}
        {(!ready || error) && <button type="button" className="btn btn-primary btn-sm" disabled={starting} onClick={() => void start()}>
          {ready ? ui("重新连接", "Reconnect") : installed ? ui("启动 Harness", "Start Harness") : ui("安装并启动", "Install and start")}
        </button>}
        {!ready && <button type="button" className="btn btn-sm btn-ghost"
          onClick={() => void openUrl("https://www.deepseek.com/harness/").catch(e => setStartupError(String(e)))}>{ui("打开官方下载页", "Open official downloads")}</button>}
      </div>
    </div>
    <p className="agent-web-note">{ui("官网对话可在 Harness 的「插件 → 更多 → DeepSeek 会话导入」中导入，然后用 @ 引用。", "Import website chats in Harness under Plugins → More → DeepSeek chat import, then reference them with @.")}</p>
  </>;
}

export function AgentPanel(props: ComponentProps<typeof AgentView> & { initialQuote?: MessageQuote }) {
  const { t: ui } = useLocale();
  const channelKey = props.chatOnly ? "wb_chat_drawer_channel" : "wb_chat_channel";
  const [channel, setChannel] = useState<ChatChannel>(() => props.surface === "side" ? "api" : savedChannel(channelKey));
  const [initialRoute] = useState<"local" | "api">(() => {
    try { return props.initialQuote || localStorage.getItem(channelKey) === "api" ? "api" : "local"; }
    catch { return props.initialQuote ? "api" : "local"; }
  });
  const [mode, setMode] = useState<"chat" | "work">("chat");
  const [workChannel, setWorkChannel] = useState<ChatChannel>(() => savedChannel("wb_work_channel"));
  const [library, setLibrary] = useState<DeepSeekLibraryOptions>();
  const [busy, setBusy] = useState(false);
  const [chatDraft] = useState(() => ({ current: {
    input: "", attachments: [],
    ...(props.surface === "side" ? { blankSession: newSession("chat", "side") } : {}),
    ...(props.initialQuote ? { quotes: [props.initialQuote] } : {}),
  } as AgentDraft }));
  const workDraft = useRef<AgentDraft>({ input: "", attachments: [] });
  const onBusyChange = props.onBusyChange;
  const reportBusy = useCallback((value: boolean) => { setBusy(value); onBusyChange?.(value); }, [onBusyChange]);
  const chooseChannel = (value: ChatChannel) => {
    if (busy) return;
    setChannel(value);
    try { localStorage.setItem(channelKey, value === "api" ? "workbench" : "web"); } catch { props.showToast("通道已切换，但偏好未能保存"); }
  };
  const chooseWorkChannel = (value: ChatChannel) => {
    if (busy) return;
    setWorkChannel(value);
    try { localStorage.setItem("wb_work_channel", value); } catch { props.showToast("通道已切换，但偏好未能保存"); }
  };
  const harness = mode === "work" && workChannel === "web";
  return <section className="agent-panel">
    {props.surface !== "side" && <div className="agent-panel-head">
      <div className="agent-mode-switch" role="group" aria-label={ui("Chat / Work 模式", "Chat / Work mode")}><button className={mode === "chat" ? "active" : ""} aria-pressed={mode === "chat"} disabled={busy} onClick={() => setMode("chat")}>Chat</button>{!props.chatOnly && <button className={mode === "work" ? "active" : ""} aria-pressed={mode === "work"} disabled={busy} onClick={() => setMode("work")}>Work</button>}</div>
      <span>{mode === "work" ? harness ? ui("官方界面 · 本机运行", "Official interface · Runs locally") : ui("API · 任务与文件", "API · Tasks and files") : channel === "web" ? ui("官网账号 · 网页服务", "Website account · Web service") : ""}</span>
      {(harness || mode === "chat" && channel === "web") && props.sidePanelToggle}
    {mode === "chat" && <div className="agent-channel-bar">
      <div className="agent-channel-switch" role="group" aria-label={ui("Chat 通道", "Chat channel")}>
        <button aria-pressed={channel === "api"} disabled={busy} onClick={() => chooseChannel("api")}>{ui("工作台对话", "Workspace Chat")}</button>
        <button aria-pressed={channel === "web"} disabled={busy} onClick={() => chooseChannel("web")}>{ui("官网版", "Website")}</button>
      </div>
    </div>}
    {mode === "work" && <div className="agent-channel-bar">
      <div className="agent-channel-switch" role="group" aria-label={ui("Work 通道", "Work channel")}>
        <button aria-pressed={!harness} disabled={busy} onClick={() => chooseWorkChannel("api")}>{ui("自定义版 · API", "Workspace API")}</button>
        <button aria-pressed={harness} disabled={busy} onClick={() => chooseWorkChannel("web")}>{ui("官方版 · Harness", "Official Harness")}</button>
      </div>
    </div>}
    </div>}
    {busy && props.surface !== "side" && <small className="agent-channel-busy" role="status">{ui("任务进行中，请先停止或完成确认再切换", "Stop or finish the current action before switching.")}</small>}
    {mode === "work" ? harness ? <DeepSeekHarness/> : <AgentView {...props} key="work" embedded localOnly={false} chatOnly={false} workOnly requireApi onBusyChange={reportBusy} draftRef={workDraft} onOpenDeepSeekLibrary={setLibrary} />
      : channel === "api" ? <AgentView {...props} key="chat" embedded unifiedChat initialRoute={initialRoute}
        modelRouteKey={`wb_chat_model_route_${props.surface === "side" ? "side" : props.chatOnly ? "drawer" : "main"}`} chatOnly workOnly={false} requireApi
        onBusyChange={reportBusy} draftRef={chatDraft} onOpenDeepSeekLibrary={setLibrary} /> : <DeepSeekWeb/>}
    {library && <DeepSeekImportDialog options={library} onClose={() => setLibrary(undefined)} />}
  </section>;
}

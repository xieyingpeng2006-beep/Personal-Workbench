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
  const [retry, setRetry] = useState(0);
  const { host, error, setError } = useAgentWebHost("web", true, retry);
  return <>
    <div className="agent-web-toolbar"><span>DeepSeek 官方网页 · 不使用 API Key</span><button className="btn btn-sm btn-ghost" onClick={() => { void invoke("agent_web_reload").catch(e => setError(String(e))); setRetry(v => v + 1); }}>重新加载</button><button className="btn btn-sm btn-ghost" onClick={() => void openUrl("https://chat.deepseek.com/").catch(e => setError(String(e)))}>浏览器打开</button></div>
    <div className="agent-web-host" ref={host}><div className="agent-web-placeholder">{error ? <><strong>官方网页暂未打开</strong><p>{error}</p></> : <><strong>正在打开 DeepSeek 官方网页</strong><p>请直接在网页内登录、聊天和上传附件。</p></>}</div></div>
    <p className="agent-web-note">网页登录与对话由官网管理；切页保留登录环境。网页未提供 Token 用量接口。待办、记账可使用自定义版会话工具中的本地助手。</p>
  </>;
}

function DeepSeekHarness() {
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
      <span>DeepSeek Harness · 官方预览版</span>
      {ready && <button type="button" className="btn btn-sm btn-ghost" onClick={() => void invoke("agent_harness_open_browser").catch(e => setStartupError(String(e)))}>浏览器打开</button>}
    </div>
    <div className="agent-web-host" ref={host}>
      <div className="agent-web-placeholder">
        <strong>{starting ? "正在准备 DeepSeek Harness" : ready ? "正在打开 Harness 官方界面" : "DeepSeek Harness"}</strong>
        {starting ? <p role="status">首次安装可能需要几分钟。可以先切回自定义版。</p> : !ready && <p>使用 Node.js 24.9 或更新版本在本机运行官方界面。</p>}
        {(startupError || error) && <p role="alert">{startupError || error}</p>}
        {(!ready || error) && <button type="button" className="btn btn-primary btn-sm" disabled={starting} onClick={() => void start()}>
          {ready ? "重新连接" : installed ? "启动 Harness" : "安装并启动"}
        </button>}
        {!ready && <button type="button" className="btn btn-sm btn-ghost"
          onClick={() => void openUrl("https://www.deepseek.com/harness/").catch(e => setStartupError(String(e)))}>打开官方下载页</button>}
      </div>
    </div>
    <p className="agent-web-note">官网对话可在 Harness 的「插件 → 更多 → DeepSeek 会话导入」中导入，然后用 @ 引用。</p>
  </>;
}

export function AgentPanel(props: ComponentProps<typeof AgentView> & { initialQuote?: MessageQuote }) {
  const channelKey = props.chatOnly ? "wb_chat_drawer_channel" : "wb_chat_channel";
  const [channel, setChannel] = useState<ChatChannel>(() => props.surface === "side" ? "api" : savedChannel(channelKey));
  const [mode, setMode] = useState<"chat" | "work">("chat");
  const [workChannel, setWorkChannel] = useState<ChatChannel>(() => savedChannel("wb_work_channel"));
  const [library, setLibrary] = useState<DeepSeekLibraryOptions>();
  const [local, setLocal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [apiDraft] = useState(() => ({ current: {
    input: "", attachments: [],
    ...(props.surface === "side" ? { blankSession: newSession("chat", "side") } : {}),
    ...(props.initialQuote ? { quotes: [props.initialQuote] } : {}),
  } as AgentDraft }));
  const localDraft = useRef<AgentDraft>({ input: "", attachments: [] });
  const workDraft = useRef<AgentDraft>({ input: "", attachments: [] });
  const onBusyChange = props.onBusyChange;
  const reportBusy = useCallback((value: boolean) => { setBusy(value); onBusyChange?.(value); }, [onBusyChange]);
  const chooseChannel = (value: ChatChannel) => {
    if (busy) return;
    setChannel(value); setLocal(false);
    try { localStorage.setItem(channelKey, value); } catch { props.showToast("通道已切换，但偏好未能保存"); }
  };
  const chooseWorkChannel = (value: ChatChannel) => {
    if (busy) return;
    setWorkChannel(value);
    try { localStorage.setItem("wb_work_channel", value); } catch { props.showToast("通道已切换，但偏好未能保存"); }
  };
  const harness = mode === "work" && workChannel === "web";
  return <section className="agent-panel">
    {props.surface !== "side" && <div className="agent-panel-head">
      <div className="agent-mode-switch" role="group" aria-label="Chat / Work 模式"><button className={mode === "chat" ? "active" : ""} aria-pressed={mode === "chat"} disabled={busy} onClick={() => { setMode("chat"); chooseChannel("api"); }}>Chat</button>{!props.chatOnly && <button className={mode === "work" ? "active" : ""} aria-pressed={mode === "work"} disabled={busy} onClick={() => { setMode("work"); setLocal(false); }}>Work</button>}</div>
      <span>{mode === "work" ? harness ? "官方界面 · 本机运行" : "API · 任务与文件" : local ? "本地规则 · 不调用 API" : channel === "web" ? "官网账号 · 网页服务" : "自定义界面 · API 按量计费"}</span>
      {(harness || mode === "chat" && channel === "web" && !local) && props.sidePanelToggle}
    {mode === "chat" && <div className="agent-channel-bar">
      <div className="agent-channel-switch" role="group" aria-label="Chat 通道">
        <button aria-pressed={!local && channel === "api"} disabled={busy} onClick={() => chooseChannel("api")}>自定义版 · API</button>
        <button aria-pressed={!local && channel === "web"} disabled={busy} onClick={() => chooseChannel("web")}>官网版</button>
      </div>
      <span className="agent-channel-info" title="两种通道均需联网；官网与 API 对话分别保存" aria-label="两种通道均需联网；官网与 API 对话分别保存">ⓘ</span>
    </div>}
    {mode === "work" && <div className="agent-channel-bar">
      <div className="agent-channel-switch" role="group" aria-label="Work 通道">
        <button aria-pressed={!harness} disabled={busy} onClick={() => chooseWorkChannel("api")}>自定义版 · API</button>
        <button aria-pressed={harness} disabled={busy} onClick={() => chooseWorkChannel("web")}>官方版 · Harness</button>
      </div>
    </div>}
    </div>}
    {busy && props.surface !== "side" && <small className="agent-channel-busy" role="status">任务进行中，请先停止或完成确认再切换</small>}
    {mode === "work" ? harness ? <DeepSeekHarness/> : <AgentView {...props} key="work" embedded localOnly={false} chatOnly={false} workOnly requireApi onBusyChange={reportBusy} draftRef={workDraft} onOpenDeepSeekLibrary={setLibrary} />
      : local || channel === "api" ? <AgentView {...props} key={local ? "local" : "api"} embedded localOnly={local} chatOnly workOnly={false} requireApi={!local}
        onToggleLocalAssistant={!props.chatOnly ? () => setLocal(value => !value) : undefined}
        onBusyChange={reportBusy} draftRef={local ? localDraft : apiDraft} onOpenDeepSeekLibrary={setLibrary} /> : <DeepSeekWeb/>}
    {library && <DeepSeekImportDialog options={library} onClose={() => setLibrary(undefined)} />}
  </section>;
}

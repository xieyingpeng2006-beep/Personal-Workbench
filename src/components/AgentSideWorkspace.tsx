import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AgentPanel } from "./AgentPanel";
import { Icon } from "../lib/icons";
import type { MessageQuote } from "../lib/agentConversation";

type SideTab = { id: string; quote?: MessageQuote };
type AgentProps = ComponentProps<typeof AgentPanel>;

const DIVIDER_SIZE = 12;
const MIN_PANE_WIDTH = 320;
const MIN_MAIN_PANE_HEIGHT = 248;
const MIN_SIDE_PANE_HEIGHT = 275;

export function AgentWorkspaceLayout({ main, side, open, hidden }: {
  main: ReactNode; side: ReactNode; open: boolean; hidden: boolean;
}) {
  const workspace = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; start: number; share: number } | null>(null);
  const [layout, setLayout] = useState({ stacked: false, available: 0 });
  const [preferredShare, setPreferredShare] = useState<number>();
  const { stacked, available } = layout;
  useLayoutEffect(() => {
    const element = workspace.current;
    if (!element || !open || hidden) return;
    const measure = () => {
      const { clientWidth, clientHeight } = element;
      const stacked = clientWidth < MIN_PANE_WIDTH * 2 + DIVIDER_SIZE;
      const available = (stacked ? clientHeight : clientWidth) - DIVIDER_SIZE;
      setLayout(current => current.stacked === stacked && current.available === available ? current : { stacked, available });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      drag.current = null;
    };
  }, [open, hidden]);

  const extent = Math.max(1, available);
  const mainMinimum = Math.max(.28, (stacked ? MIN_MAIN_PANE_HEIGHT : MIN_PANE_WIDTH) / extent);
  const sideMinimum = Math.max(.28, (stacked ? MIN_SIDE_PANE_HEIGHT : MIN_PANE_WIDTH) / extent);
  const min = sideMinimum / Math.max(1, mainMinimum + sideMinimum);
  const max = Math.max(min, 1 - mainMinimum);
  const clampShare = (value: number) => Math.min(max, Math.max(min, value));
  const sideShare = clampShare(preferredShare ?? (stacked ? .52 : .38));
  const trackSize = {
    "--agent-main-track": `${1 - sideShare}fr`,
    "--agent-side-track": `${sideShare}fr`,
    "--agent-divider-size": `${DIVIDER_SIZE}px`,
  } as CSSProperties;
  return (
    <div ref={workspace} className="agent-workspace" hidden={hidden} data-split={open} data-stacked={open && stacked} style={open ? trackSize : undefined}>
      {main}
      {open && <div className="agent-workspace-divider" role="separator" tabIndex={0}
        aria-label="调整侧边面板比例" aria-controls="agent-side-workspace" aria-orientation={stacked ? "horizontal" : "vertical"}
        aria-valuemin={Math.round(min * 100)} aria-valuemax={Math.round(max * 100)} aria-valuenow={Math.round(sideShare * 100)}
        title="拖动调整比例，双击恢复默认"
        onPointerDown={event => {
          if (event.button !== 0 || drag.current) return;
          event.preventDefault();
          const handle = event.currentTarget;
          handle.focus({ preventScroll: true });
          handle.setPointerCapture(event.pointerId);
          handle.dataset.dragging = "true";
          drag.current = { pointer: event.pointerId, start: stacked ? event.clientY : event.clientX, share: sideShare };
        }}
        onPointerMove={event => {
          const start = drag.current;
          if (start?.pointer !== event.pointerId || available <= 0) return;
          const coordinate = stacked ? event.clientY : event.clientX;
          setPreferredShare(clampShare(start.share - (coordinate - start.start) / available));
        }}
        onLostPointerCapture={event => {
          if (drag.current?.pointer !== event.pointerId) return;
          drag.current = null;
          delete event.currentTarget.dataset.dragging;
        }}
        onDoubleClick={() => setPreferredShare(undefined)}
        onKeyDown={event => {
          let next: number;
          switch (event.key) {
            case stacked ? "ArrowUp" : "ArrowLeft": next = sideShare + .04; break;
            case stacked ? "ArrowDown" : "ArrowRight": next = sideShare - .04; break;
            case "Home": next = min; break;
            case "End": next = max; break;
            default: return;
          }
          event.preventDefault();
          setPreferredShare(clampShare(next));
        }}
      />}
      {side}
    </div>
  );
}

function SideChat({ tab, shown, agent, claim, report }: {
  tab: SideTab; shown: boolean; agent: AgentProps; claim: (tab: string, session: string) => boolean; report: (tab: string, busy: boolean) => void;
}) {
  const claimSession = useCallback((session: string) => claim(tab.id, session), [claim, tab.id]);
  const onBusyChange = useCallback((busy: boolean) => report(tab.id, busy), [report, tab.id]);
  return <div className="agent-side-chat" role="tabpanel" id={`side-chat-${tab.id}`} aria-labelledby={`side-tab-${tab.id}`} hidden={!shown}>
    <AgentPanel {...agent} showPet={false} chatOnly surface="side" initialQuote={tab.quote}
      claimSession={claimSession} onBusyChange={onBusyChange}/>
  </div>;
}

export function AgentSideWorkspace({ open, close, request, agent }: {
  open: boolean; close: () => void; request?: MessageQuote; agent: AgentProps;
}) {
  const [tabs, setTabs] = useState<SideTab[]>([]);
  const [active, setActive] = useState("");
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [webOpen, setWebOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [shortcutBusy, setShortcutBusy] = useState(false);
  const shortcutLock = useRef(false);
  const claims = useRef(new Map<string, string>());
  const requestHandled = useRef<string | undefined>(undefined);
  const addTab = (quote?: MessageQuote) => {
    const tab = { id: crypto.randomUUID(), quote };
    setTabs(current => [...current, tab]); setActive(tab.id);
  };
  useEffect(() => {
    if (!open) return;
    if (request && requestHandled.current !== request.id) {
      requestHandled.current = request.id;
      addTab(request);
    } else if (!tabs.length) addTab();
  }, [open, request, tabs.length]);
  const claim = useCallback((tabId: string, sessionId: string) => {
    for (const [tab, session] of claims.current) if (tab !== tabId && session === sessionId) return false;
    claims.current.set(tabId, sessionId);
    return true;
  }, []);
  const report = useCallback((tab: string, value: boolean) => setBusy(current => current[tab] === value ? current : { ...current, [tab]: value }), []);
  const closeTab = (tab: SideTab) => {
    if (busy[tab.id]) return;
    const remaining = tabs.filter(value => value.id !== tab.id);
    claims.current.delete(tab.id);
    setBusy(current => { const next = { ...current }; delete next[tab.id]; return next; });
    setTabs(remaining);
    if (active === tab.id) setActive(remaining[Math.min(tabs.indexOf(tab), remaining.length - 1)]?.id ?? "");
    if (!remaining.length) close();
  };
  const runShortcut = async (action: () => Promise<unknown>) => {
    if (shortcutLock.current) return;
    shortcutLock.current = true;
    setShortcutBusy(true);
    try { await action(); }
    catch (error) { agent.showToast("打开失败：" + (error instanceof Error ? error.message : String(error))); }
    finally { shortcutLock.current = false; setShortcutBusy(false); }
  };
  const openWeb = async () => {
    const text = address.trim();
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`);
    if (!["https:", "http:"].includes(url.protocol) || !url.hostname || url.username || url.password) throw Error("请输入有效的 HTTP(S) 网址");
    await invoke("launch_app", { target: url.href });
    setWebOpen(false);
  };
  return <aside id="agent-side-workspace" className="agent-side-workspace" aria-label="Agent 侧边面板" hidden={!open}>
    <header className="agent-side-heading">
      <strong>侧边面板</strong>
      <div className="agent-side-shortcuts" aria-label="侧边快捷操作">
        <button type="button" className="btn btn-sm btn-soft" disabled={shortcutBusy} onClick={() => void runShortcut(() => invoke("agent_open_local", { folder: false }))}><Icon name="review" size={15}/>打开文件</button>
        <button type="button" className="btn btn-sm btn-soft" disabled={shortcutBusy} onClick={() => void runShortcut(() => invoke("agent_open_local", { folder: true }))}><Icon name="folder" size={15}/>打开文件夹</button>
        <button type="button" className="btn btn-sm btn-soft" aria-expanded={webOpen} onClick={() => setWebOpen(value => !value)}><Icon name="globe" size={15}/>打开网页</button>
      </div>
      <button type="button" className="icon-btn" aria-label="关闭侧边面板" title="关闭侧边面板" onClick={close}><Icon name="close" size={17}/></button>
    </header>
    {webOpen && <form className="agent-side-address" onSubmit={event => { event.preventDefault(); void runShortcut(openWeb); }}>
      <input className="input" aria-label="网页地址" placeholder="输入网址" inputMode="url" autoFocus value={address} onChange={event => setAddress(event.target.value)}/>
      <button className="btn btn-sm btn-primary" disabled={shortcutBusy || !address.trim()}>在浏览器打开</button>
    </form>}
    <div className="agent-side-tabs">
      <div role="tablist" aria-label="侧边会话" className="agent-side-tablist" onKeyDown={event => {
        if (!(event.target as HTMLElement).matches('[role="tab"]') || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        const index = tabs.findIndex(tab => tab.id === active);
        const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
        event.preventDefault();
        setActive(tabs[next].id);
        document.getElementById(`side-tab-${tabs[next].id}`)?.focus();
      }}>
        {tabs.map((tab, index) => <div key={tab.id} className="agent-side-tab" data-active={tab.id === active}>
          <button type="button" role="tab" aria-selected={tab.id === active} id={`side-tab-${tab.id}`}
            tabIndex={tab.id === active ? 0 : -1} aria-controls={`side-chat-${tab.id}`}
            onClick={() => setActive(tab.id)} title={tab.quote?.title ?? `侧边会话 ${index + 1}`}>
            {tab.quote ? `摘录 · ${tab.quote.title}` : `侧边会话 ${index + 1}`}
          </button>
          <button type="button" title={busy[tab.id] ? "请先完成或停止本轮" : "关闭会话标签"} aria-label={`关闭侧边会话 ${index + 1}`}
            disabled={busy[tab.id]} onClick={() => closeTab(tab)}><Icon name="close" size={12}/></button>
        </div>)}
      </div>
      <button type="button" className="icon-btn" aria-label="新建侧边会话" title="新建侧边会话" onClick={() => addTab()}><Icon name="plus" size={17}/></button>
    </div>
    {tabs.map(tab => <SideChat key={tab.id} tab={tab} shown={tab.id === active} agent={agent} claim={claim} report={report}/>)}
  </aside>;
}

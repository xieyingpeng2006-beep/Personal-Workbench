import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Icon } from "../lib/icons";
import type { Workspace } from "../lib/agentConversation";

const KEY = "wb_agent_recent_workspaces";
const connected = new Map<string, Workspace>();
const folderName = (path: string) => { const parts = path.split(/[\\/]/).filter(Boolean); return parts[parts.length - 1] || path; };
const pathKey = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const uniquePaths = (paths: string[]) => [...new Map(paths.map(p => [pathKey(p), p])).values()];
function recentPaths(): string[] {
  try { const value: unknown = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(value) ? uniquePaths(value.filter((p): p is string => typeof p === "string" && !!p.trim())).slice(0, 12) : []; } catch { return []; }
}
export function AgentWorkspacePicker({ workspace, disabled, change, onBusyChange }: {
  workspace?: Workspace; disabled: boolean; change: (workspace?: Workspace) => Promise<void>; onBusyChange: (busy: boolean) => void;
}) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState("");
  const [recent, setRecent] = useState(recentPaths), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), search = useRef<HTMLInputElement>(null), lock = useRef(false);
  const close = () => { setOpen(false); setError(""); };
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!lock.current && !root.current?.contains(e.target as Node)) close(); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!lock.current) { close(); trigger.current?.focus(); } } };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape, true); };
  }, [open]);
  const choose = async (path?: string, disconnect = false) => {
    if (lock.current || disabled) return;
    if (path && workspace && pathKey(path) === pathKey(workspace.path) && connected.get(pathKey(path))?.id === workspace.id) { close(); trigger.current?.focus(); return; }
    lock.current = true; setBusy(true); onBusyChange(true); setError("");
    try {
      // Persisted paths are suggestions, never filesystem grants. Reconnect via the native dialog.
      const value = disconnect ? undefined : (path && connected.get(pathKey(path))) || await invoke<Workspace | null>("agent_workspace_pick");
      if (value === null) return;
      if (!value || !workspace || pathKey(value.path) !== pathKey(workspace.path) || value.id !== workspace.id) await change(value);
      if (value) {
        connected.set(pathKey(value.path), value);
        const paths = [value.path, ...recentPaths().filter(p => pathKey(p) !== pathKey(value.path))].slice(0,12);
        setRecent(paths);
        try { localStorage.setItem(KEY, JSON.stringify(paths)); } catch { /* The session is saved; recents are optional. */ }
      }
      close(); trigger.current?.focus();
    } catch (e) { setError("工作区未更改：" + String(e)); }
    finally { lock.current = false; setBusy(false); onBusyChange(false); }
  };
  const paths = uniquePaths([...recent, ...(workspace ? [workspace.path] : [])]).filter(p => p.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <div className="agent-workspace-picker" ref={root} onBlur={e => { if (!lock.current && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close(); }}>
    <button ref={trigger} className="agent-workspace-trigger" disabled={disabled || busy} aria-label="选择工作区" aria-expanded={open} title={workspace?.path || "连接本地文件夹，读取资料并保存成果"} onClick={() => { if (open) close(); else { setOpen(true); setRecent(recentPaths()); setQuery(""); requestAnimationFrame(() => search.current?.focus()); } }}><Icon name="folder" size={16}/><span>{workspace ? folderName(workspace.path) : "选择工作区"}</span><small>⌄</small></button>
    <span className="agent-workspace-host"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="4" y="3" width="16" height="13" rx="2"/><path d="m4 16-2 4h20l-2-4"/></svg>此计算机</span>
    {open && <section className="agent-workspace-menu" role="dialog" aria-label="工作区" aria-busy={busy}>
      <input className="input" ref={search} aria-label="搜索工作区" placeholder="搜索工作区" value={query} onChange={e => setQuery(e.target.value)}/>
      <div className="agent-workspace-recents">{paths.map(path => <button key={path} disabled={disabled || busy} title={path} aria-pressed={!!workspace && pathKey(path) === pathKey(workspace.path)} onClick={() => void choose(path)}><Icon name="folder" size={17}/><span><strong>{folderName(path)}</strong><small>{path}</small></span>{!!workspace && pathKey(path) === pathKey(workspace.path) ? <Icon name="check" size={15}/> : !connected.has(pathKey(path)) && <small title="重新选择文件夹以授权访问">连接</small>}</button>)}{!paths.length && <p className="agent-picker-empty">{query ? "没有匹配的工作区" : "暂无最近工作区"}</p>}</div>
      <div className="agent-workspace-menu-footer"><button disabled={disabled || busy} onClick={() => void choose()}><Icon name="plus" size={17}/>选择文件夹…</button><button disabled={disabled || busy || !workspace} onClick={() => void choose(undefined, true)}><Icon name="close" size={17}/>不在工作区中工作</button></div>

      {error && <p className="agent-picker-error" role="alert">{error}</p>}
    </section>}
  </div>;
}

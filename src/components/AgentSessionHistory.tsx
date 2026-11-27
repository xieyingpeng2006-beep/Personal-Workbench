import { useLocale } from "../lib/locale";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../lib/icons";
import type { AgentSessionSummary } from "../lib/agentConversation";

function group(session: AgentSessionSummary) {
  if (session.pinned) return "置顶";
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(session.updated); day.setHours(0, 0, 0, 0);
  const days = Math.round((today.getTime() - day.getTime()) / 86400000);
  return days <= 0 ? "今天" : days === 1 ? "昨天" : days < 7 ? "7 天内" : days < 30 ? "30 天内" : "更早";
}
export function AgentSessionHistory({ current, sessions, disabled, refresh, select, create, edit, remove, copy }: {
  current: AgentSessionSummary; sessions: AgentSessionSummary[]; disabled: boolean;
  refresh: () => Promise<void>; select: (s: AgentSessionSummary) => Promise<void>; create: () => Promise<void>;
  edit: (id: string, patch: { title?: string; pinned?: boolean }) => Promise<void>;
  remove: (ids: string[]) => Promise<void>; copy: (id: string) => Promise<void>;
}) {
  const { t: ui } = useLocale();
  const [open, setOpen] = useState(false), [query, setQuery] = useState("");
  const [menu, setMenu] = useState<string | null>(null), [rename, setRename] = useState<string | null>(null), [name, setName] = useState("");
  const [multi, setMulti] = useState(false), [selected, setSelected] = useState<string[]>([]), [confirm, setConfirm] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), search = useRef<HTMLInputElement>(null);
  const locked = disabled || busy;
  const close = () => { setOpen(false); setMenu(null); setRename(null); setConfirm([]); setError(""); setMulti(false); setSelected([]); };
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!busy && !root.current?.contains(e.target as Node)) close(); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (busy) return; if (confirm.length) setConfirm([]); else if (rename) setRename(null); else if (menu) setMenu(null); else { close(); trigger.current?.focus(); } } };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape, true); };
  }, [open, busy, menu, rename, confirm.length]);
  const run = async (action: () => Promise<void>, done?: () => void) => {
    if (busy) return;
    setBusy(true); setError("");
    try { await action(); done?.(); } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };
  const values = sessions.map(s => s.id === current.id ? current : s).filter(s => s.mode === current.mode && s.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).sort((a,b) => Number(!!b.pinned)-Number(!!a.pinned) || b.updated-a.updated);
  const groups = ["置顶", "今天", "昨天", "7 天内", "30 天内", "更早"];
  return <div className="agent-history" ref={root} onBlur={e => { if (!busy && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close(); }}>
    <button className="agent-history-trigger" ref={trigger} aria-label={ui("历史会话", "Chat history")} aria-expanded={open} disabled={disabled} title={current.title} onClick={() => {
      if (open) close(); else { setOpen(true); setQuery(""); void run(refresh); requestAnimationFrame(() => search.current?.focus()); }
    }}><Icon name="chat" size={16}/><span>{current.title}</span><span className="agent-menu-chevron" aria-hidden="true"><Icon name="chevron-down" size={14}/></span></button>
    {open && <section className="agent-history-panel" role="dialog" aria-label={`${current.mode === "chat" ? "Chat" : "Work"} 会话记录`} aria-busy={busy}>
      <header><strong>{current.mode === "chat" ? "Chat" : "Work"} {ui("会话", "chats")}</strong><button className="icon-btn" aria-label={ui("关闭会话记录", "Close chat history")} disabled={busy} onClick={() => { close(); trigger.current?.focus(); }}><Icon name="close" size={16}/></button></header>
      <input ref={search} className="input" aria-label={ui("搜索会话", "Search chats")} placeholder={ui("搜索会话", "Search chats")} value={query} onChange={e => setQuery(e.target.value)}/>
      <button className="agent-history-new" disabled={locked} onClick={() => void run(create, close)}><Icon name="plus" size={18}/>{ui("开启新会话", "Start a new chat")}</button>
      <div className="agent-history-list">
        {groups.map(label => { const items = values.filter(s => group(s) === label); return items.length > 0 && <section key={label} aria-label={label}><h4>{label}</h4>{items.map(s => <div className="agent-history-item" key={s.id}>
          <div className="agent-history-row" data-current={s.id === current.id}>
            {multi && <input type="checkbox" aria-label={`选择 ${s.title}`} checked={selected.includes(s.id)} disabled={locked} onChange={e => setSelected(v => e.target.checked ? [...v,s.id] : v.filter(id => id !== s.id))}/>}
            <button className="agent-history-select" disabled={locked} aria-current={s.id === current.id ? "true" : undefined} onClick={() => void run(() => select(s), close)} title={s.title}>{s.title}</button>
            {!multi && <button className="agent-history-more" aria-label={`会话操作 ${s.title}`} aria-expanded={menu === s.id} disabled={locked} onClick={() => { setMenu(menu === s.id ? null : s.id); setRename(null); }}>···</button>}
          </div>
          {menu === s.id && !multi && <div className="agent-history-actions" role="group" aria-label={`${s.title} 的操作`}>
            <button disabled={locked} onClick={() => { setRename(s.id); setName(s.title); }}>{ui("重命名", "Rename")}</button>
            <button disabled={locked} onClick={() => void run(() => edit(s.id, { pinned: !s.pinned }), () => setMenu(null))}>{s.pinned ? ui("取消置顶", "Unpin") : ui("置顶", "Pin")}</button>
            <button disabled={locked} onClick={() => void run(() => copy(s.id), () => setMenu(null))}>{ui("复制对话", "Copy chat")}</button>
            <button disabled={locked} onClick={() => { setMulti(true); setSelected([s.id]); setMenu(null); }}>{ui("多选", "Select multiple")}</button>
            <button className="agent-danger" disabled={locked} onClick={() => { setConfirm([s.id]); setMenu(null); }}>{ui("删除", "Delete")}</button>
          </div>}
        </div>)}</section>; })}
        {!values.length && <p className="agent-picker-empty">{ui("没有匹配的会话", "No matching chats")}</p>}
      </div>
      {rename && <form className="agent-history-confirm" onSubmit={e => { e.preventDefault(); void run(() => edit(rename, {title:name}), () => { setRename(null); setMenu(null); }); }}>
        <label>{ui("会话名称", "Chat name")}<input className="input" aria-label={ui("会话名称", "Chat name")} autoFocus maxLength={100} value={name} onChange={e => setName(e.target.value)}/></label>
        <div><button type="button" disabled={locked} onClick={() => setRename(null)}>{ui("取消", "Cancel")}</button><button disabled={locked || !name.trim()} type="submit">{ui("保存名称", "Save name")}</button></div>
      </form>}
      {multi && !confirm.length && <footer className="agent-history-batch"><button disabled={locked} onClick={() => setSelected(values.map(s => s.id))}>{ui("全选结果", "Select all results")}</button><button disabled={locked} onClick={() => { setMulti(false); setSelected([]); }}>{ui("取消多选", "Clear selection")}</button><button className="agent-danger" disabled={locked || !selected.length} onClick={() => setConfirm(selected)}>{ui("删除所选 (", "Delete selected (")}{selected.length})</button></footer>}
      {!!confirm.length && <div className="agent-history-confirm" role="alertdialog" aria-label={ui("确认删除会话", "Confirm chat deletion")}><strong>{ui("删除", "Delete")} {confirm.length} {ui("个会话？", " chats?")}</strong><p>{ui("删除本地对话与附件记录，无法撤销。已保存到工作区的文件会保留。", "Permanently delete local chats and attachment records. Files saved to a workspace are kept.")}</p><div><button disabled={locked} onClick={() => setConfirm([])}>{ui("取消", "Cancel")}</button><button className="agent-danger" disabled={locked} onClick={() => void run(() => remove(confirm), () => { setConfirm([]); setSelected([]); setMulti(false); })}>{ui("确认删除", "Confirm deletion")}</button></div></div>}
      {error && <p role="alert" className="agent-picker-error">{ui("操作失败，记录已保留：", "Action failed. Records were kept:")}{error}</p>}
    </section>}
  </div>;
}

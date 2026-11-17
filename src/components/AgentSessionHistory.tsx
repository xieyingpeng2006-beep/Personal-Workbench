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
    <button className="agent-history-trigger" ref={trigger} aria-label="历史会话" aria-expanded={open} disabled={disabled} title={current.title} onClick={() => {
      if (open) close(); else { setOpen(true); setQuery(""); void run(refresh); requestAnimationFrame(() => search.current?.focus()); }
    }}><Icon name="chat" size={16}/><span>{current.title}</span><span className="agent-menu-chevron" aria-hidden="true"><Icon name="chevron-down" size={14}/></span></button>
    {open && <section className="agent-history-panel" role="dialog" aria-label={`${current.mode === "chat" ? "Chat" : "Work"} 会话记录`} aria-busy={busy}>
      <header><strong>{current.mode === "chat" ? "Chat" : "Work"} 会话</strong><button className="icon-btn" aria-label="关闭会话记录" disabled={busy} onClick={() => { close(); trigger.current?.focus(); }}><Icon name="close" size={16}/></button></header>
      <input ref={search} className="input" aria-label="搜索会话" placeholder="搜索会话" value={query} onChange={e => setQuery(e.target.value)}/>
      <button className="agent-history-new" disabled={locked} onClick={() => void run(create, close)}><Icon name="plus" size={18}/>开启新会话</button>
      <div className="agent-history-list">
        {groups.map(label => { const items = values.filter(s => group(s) === label); return items.length > 0 && <section key={label} aria-label={label}><h4>{label}</h4>{items.map(s => <div className="agent-history-item" key={s.id}>
          <div className="agent-history-row" data-current={s.id === current.id}>
            {multi && <input type="checkbox" aria-label={`选择 ${s.title}`} checked={selected.includes(s.id)} disabled={locked} onChange={e => setSelected(v => e.target.checked ? [...v,s.id] : v.filter(id => id !== s.id))}/>}
            <button className="agent-history-select" disabled={locked} aria-current={s.id === current.id ? "true" : undefined} onClick={() => void run(() => select(s), close)} title={s.title}>{s.title}</button>
            {!multi && <button className="agent-history-more" aria-label={`会话操作 ${s.title}`} aria-expanded={menu === s.id} disabled={locked} onClick={() => { setMenu(menu === s.id ? null : s.id); setRename(null); }}>···</button>}
          </div>
          {menu === s.id && !multi && <div className="agent-history-actions" role="group" aria-label={`${s.title} 的操作`}>
            <button disabled={locked} onClick={() => { setRename(s.id); setName(s.title); }}>重命名</button>
            <button disabled={locked} onClick={() => void run(() => edit(s.id, { pinned: !s.pinned }), () => setMenu(null))}>{s.pinned ? "取消置顶" : "置顶"}</button>
            <button disabled={locked} onClick={() => void run(() => copy(s.id), () => setMenu(null))}>复制对话</button>
            <button disabled={locked} onClick={() => { setMulti(true); setSelected([s.id]); setMenu(null); }}>多选</button>
            <button className="agent-danger" disabled={locked} onClick={() => { setConfirm([s.id]); setMenu(null); }}>删除</button>
          </div>}
        </div>)}</section>; })}
        {!values.length && <p className="agent-picker-empty">没有匹配的会话</p>}
      </div>
      {rename && <form className="agent-history-confirm" onSubmit={e => { e.preventDefault(); void run(() => edit(rename, {title:name}), () => { setRename(null); setMenu(null); }); }}>
        <label>会话名称<input className="input" aria-label="会话名称" autoFocus maxLength={100} value={name} onChange={e => setName(e.target.value)}/></label>
        <div><button type="button" disabled={locked} onClick={() => setRename(null)}>取消</button><button disabled={locked || !name.trim()} type="submit">保存名称</button></div>
      </form>}
      {multi && !confirm.length && <footer className="agent-history-batch"><button disabled={locked} onClick={() => setSelected(values.map(s => s.id))}>全选结果</button><button disabled={locked} onClick={() => { setMulti(false); setSelected([]); }}>取消多选</button><button className="agent-danger" disabled={locked || !selected.length} onClick={() => setConfirm(selected)}>删除所选 ({selected.length})</button></footer>}
      {!!confirm.length && <div className="agent-history-confirm" role="alertdialog" aria-label="确认删除会话"><strong>删除 {confirm.length} 个会话？</strong><p>删除本地对话与附件记录，无法撤销。已保存到工作区的文件会保留。</p><div><button disabled={locked} onClick={() => setConfirm([])}>取消</button><button className="agent-danger" disabled={locked} onClick={() => void run(() => remove(confirm), () => { setConfirm([]); setSelected([]); setMulti(false); })}>确认删除</button></div></div>}
      {error && <p role="alert" className="agent-picker-error">操作失败，记录已保留：{error}</p>}
    </section>}
  </div>;
}

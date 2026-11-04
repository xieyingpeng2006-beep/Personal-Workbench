import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { deleteMemory, editMemory, listMemory, saveMemory } from "../lib/db";
import { DEFAULT_AGENT_PROFILE, importAgentAvatar, saveAgentProfile, type AgentProfile } from "../lib/agentProfile";
import { Icon } from "../lib/icons";
import { PetModuleEditor } from "./PetModuleEditor";

export function AgentProfileSettings({ profile, onClose }: { profile: AgentProfile; onClose: () => void }) {
  const [draft, setDraft] = useState({ ...profile });
  const [tab, setTab] = useState<"profile" | "pet" | "memory">("profile");
  const [memories, setMemories] = useState<Awaited<ReturnType<typeof listMemory>>>([]);
  const [memory, setMemory] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const dialog = useRef<HTMLDivElement>(null);
  const lock = useRef(false);
  const close = () => { if (!lock.current) onClose(); };
  const run = async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(""); setStatus("");
    try { await fn(); } catch (e) { setError(String(e)); }
    finally { lock.current = false; setBusy(false); }
  };
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
      if (e.key === "Tab") {
        const nodes = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]') ?? []);
        if (!nodes.length) { e.preventDefault(); return; }
        const first = nodes[0], last = nodes[nodes.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("keydown", key, true); previous?.focus(); };
  }, []);
  useEffect(() => {
    if (tab !== "memory") return;
    let active = true;
    void listMemory().then(rows => { if (active) setMemories(rows); }).catch(() => { if (active) setError("记忆读取失败，请重新打开记忆页"); });
    return () => { active = false; };
  }, [tab]);
  return createPortal(<div className="modal-mask show agent-profile-mask" onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div ref={dialog} className="modal agent-profile-dialog" role="dialog" aria-modal="true" aria-label="助手设置" tabIndex={-1}>
      <header><h3>助手设置</h3><button className="icon-btn agent-profile-close" aria-label="关闭助手设置" disabled={busy} onClick={close}><Icon name="close" size={22}/></button></header>
      <div className="agent-profile-tabs" role="group" aria-label="助手设置页面">
        <button aria-pressed={tab === "profile"} disabled={busy} onClick={() => setTab("profile")}>名字与形象</button>
        <button aria-pressed={tab === "pet"} disabled={busy} onClick={() => setTab("pet")}>桌宠模组</button>
        <button aria-pressed={tab === "memory"} disabled={busy} onClick={() => setTab("memory")}>记忆管理</button>
      </div>
      <div className="agent-profile-body" key={tab}>
        {tab === "profile" ? <>
          <div className="agent-profile-avatar"><img src={draft.avatar || "/whale/avatar.png"} alt="助手形象预览"/><div>
            <label className="btn btn-sm">上传形象<input type="file" accept="image/png,image/jpeg,image/webp" aria-label="上传助手形象" disabled={busy} onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void run(async () => { const avatar = await importAgentAvatar(file); setDraft(p => ({ ...p, avatar })); }); }}/></label>
            <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setDraft(p => ({ ...p, avatar: "" }))}>恢复鲸鱼娘形象</button><small>头像与静态备用形象；PNG / JPG / WebP，最大 5 MiB。</small><button className="btn btn-sm btn-ghost" disabled={busy} onClick={()=>setTab("pet")}>配置整套桌宠形象与动作 →</button>
          </div></div>
          <label className="field">助手名字<input className="input" aria-label="助手名字" maxLength={32} value={draft.name} disabled={busy} onChange={e => setDraft(p => ({ ...p, name: e.target.value }))}/></label>
          <label className="field">默认要求<textarea className="textarea" aria-label="默认要求" rows={5} maxLength={6000} value={draft.instructions} disabled={busy} placeholder="例如：用中文回答，先给结论；代码附上使用方法。" onChange={e => setDraft(p => ({ ...p, instructions: e.target.value }))}/><small>{draft.instructions.length} / 6000 · 保存后从下一轮对话起生效</small></label>
          <label className="agent-memory-toggle"><input type="checkbox" checked={draft.memoryEnabled} disabled={busy} onChange={e => setDraft(p => ({ ...p, memoryEnabled: e.target.checked }))}/>使用长期记忆</label>
          <p className="agent-profile-note">Chat 自定义 API、Work 和抽屉共用这些设置。默认要求与启用的相关记忆会随请求发给所选服务商；官网版由官网管理。</p>
          <p className="agent-profile-note">关闭记忆后保留已存内容，后续请求不再注入或检索。当前对话中已经出现的内容仍属于对话历史。</p>
        </> : tab === "pet" ? <PetModuleEditor profile={draft} onChange={pet=>setDraft(p=>({...p,pet}))} busy={busy} run={run}/> : <>
          <p className="agent-profile-note">可手动添加，或在聊天中说“记住……”。这里展示最近 100 条记忆；删除不改写已有聊天记录。</p>
          <label className="field">{editing ? "编辑记忆" : "添加记忆"}<textarea className="textarea" aria-label="记忆内容" rows={3} maxLength={2000} value={memory} disabled={busy} onChange={e => setMemory(e.target.value)}/></label>
          <div className="agent-memory-actions"><button className="btn btn-sm btn-soft" disabled={busy || !memory.trim()} onClick={() => void run(async () => {
            if (editing) await editMemory(editing, memory); else await saveMemory(memory.trim());
            setMemory(""); setEditing(null); setMemories(await listMemory()); setStatus("记忆已保存");
          })}>{editing ? "保存记忆" : "添加记忆"}</button>{editing && <button className="btn btn-sm" disabled={busy} onClick={() => { setEditing(null); setMemory(""); }}>取消编辑</button>}</div>
          <div className="agent-memory-list">{!memories.length && <p>暂无已保存的记忆</p>}{memories.map(m => <article key={m.id}><p>{m.content}</p><div className="agent-memory-actions">
            <button className="btn btn-sm btn-ghost" disabled={busy} aria-label={`编辑记忆 ${m.content.slice(0, 20)}`} onClick={() => { setEditing(m.id); setMemory(m.content); setRemoving(null); }}>编辑</button>
            {removing === m.id ? <><button className="btn btn-sm btn-danger" disabled={busy} onClick={() => void run(async () => { await deleteMemory(m.id); setMemories(rows => rows.filter(r => r.id !== m.id)); setRemoving(null); if (editing === m.id) { setEditing(null); setMemory(""); } setStatus("记忆已删除"); })}>确认删除</button><button className="btn btn-sm" disabled={busy} onClick={() => setRemoving(null)}>取消</button></> : <button className="btn btn-sm btn-ghost" disabled={busy} aria-label={`删除记忆 ${m.content.slice(0, 20)}`} onClick={() => setRemoving(m.id)}>删除</button>}
          </div></article>)}</div>
        </>}
        {error && <p role="alert">{error}</p>}{status && <p role="status">{status}</p>}
      </div>
      <footer>{tab !== "memory" && <><button className="btn btn-ghost" disabled={busy} onClick={() => setDraft({ ...DEFAULT_AGENT_PROFILE })}>恢复默认设置</button><button className="btn btn-primary" disabled={busy || !draft.name.trim()} onClick={() => void run(async () => { await saveAgentProfile(draft); setStatus("助手设置已保存"); })}>{busy ? "处理中…" : "保存设置"}</button></>}<button className="btn" disabled={busy} onClick={close}>关闭</button></footer>
    </div>
  </div>, document.body);
}

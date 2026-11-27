import { useLocale } from "../lib/locale";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { deleteMemory, editMemory, listMemory, saveMemory, type MemoryScope } from "../lib/db";
import { DEFAULT_AGENT_PROFILE, importAgentAvatar, saveAgentProfile, type AgentProfile } from "../lib/agentProfile";
import { Icon } from "../lib/icons";
import type { AgentMode } from "../lib/agentWork";
import { PetModuleEditor } from "./PetModuleEditor";

export function AgentProfileSettings({ profile, mode = "chat", onClose }: { profile: AgentProfile; mode?: AgentMode; onClose: () => void }) {
  const { t: ui } = useLocale();
  const [draft, setDraft] = useState({ ...profile });
  const [tab, setTab] = useState<"profile" | "pet" | "memory">("profile");
  const [scope, setScope] = useState<MemoryScope>(mode);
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
    void listMemory(scope).then(rows => { if (active) setMemories(rows); }).catch(() => { if (active) setError("记忆读取失败，请重新打开记忆页"); });
    return () => { active = false; };
  }, [tab, scope]);
  return createPortal(<div className="modal-mask show agent-profile-mask" onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div ref={dialog} className="modal agent-profile-dialog" role="dialog" aria-modal="true" aria-label={ui("助手设置", "Assistant settings")} tabIndex={-1}>
      <header><h3>{ui("助手设置", "Assistant settings")}</h3><button className="icon-btn agent-profile-close" aria-label={ui("关闭助手设置", "Close assistant settings")} disabled={busy} onClick={close}><Icon name="close" size={22}/></button></header>
      <div className="agent-profile-tabs" role="group" aria-label={ui("助手设置页面", "Assistant settings pages")}>
        <button aria-pressed={tab === "profile"} disabled={busy} onClick={() => setTab("profile")}>{ui("名字与形象", "Name and appearance")}</button>
        <button aria-pressed={tab === "pet"} disabled={busy} onClick={() => setTab("pet")}>{ui("桌宠模组", "Desktop pet")}</button>
        <button aria-pressed={tab === "memory"} disabled={busy} onClick={() => setTab("memory")}>{ui("记忆管理", "Memory")}</button>
      </div>
      <div className="agent-profile-body" key={tab}>
        {tab === "profile" ? <>
          <div className="agent-profile-avatar"><img src={draft.avatar || "/whale/avatar.png"} alt={ui("助手形象预览", "Assistant avatar preview")}/><div>
            <label className="btn btn-sm">{ui("上传形象", "Upload avatar")}<input type="file" accept="image/png,image/jpeg,image/webp" aria-label={ui("上传助手形象", "Upload assistant avatar")} disabled={busy} onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void run(async () => { const avatar = await importAgentAvatar(file); setDraft(p => ({ ...p, avatar })); }); }}/></label>
            <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setDraft(p => ({ ...p, avatar: "" }))}>{ui("恢复鲸鱼娘形象", "Restore default avatar")}</button><small>头像与静态备用形象；PNG / JPG / WebP，最大 5 MiB。</small><button className="btn btn-sm btn-ghost" disabled={busy} onClick={()=>setTab("pet")}>配置整套桌宠形象与动作 →</button>
          </div></div>
          <label className="field">{ui("助手名字", "Assistant name")}<input className="input" aria-label={ui("助手名字", "Assistant name")} maxLength={32} value={draft.name} disabled={busy} onChange={e => setDraft(p => ({ ...p, name: e.target.value }))}/></label>
          <label className="field">{ui("默认要求", "Default instructions")}<textarea className="textarea" aria-label={ui("默认要求", "Default instructions")} rows={5} maxLength={6000} value={draft.instructions} disabled={busy} placeholder={ui("例如：用中文回答，先给结论；代码附上使用方法。", "For example: Answer in English and lead with the conclusion.")} onChange={e => setDraft(p => ({ ...p, instructions: e.target.value }))}/><small>{draft.instructions.length} / 6000 · 保存后从下一轮对话起生效</small></label>
          <label className="agent-memory-toggle"><input type="checkbox" checked={draft.memoryEnabled} disabled={busy} onChange={e => setDraft(p => ({ ...p, memoryEnabled: e.target.checked }))}/>{ui("使用长期记忆", "Use long-term memory")}</label>
          <p className="agent-profile-note">助手形象与默认要求适用于自定义 API。Chat 和 Work 的长期记忆分别保存。</p>
          <p className="agent-profile-note">关闭记忆后保留已存内容，后续请求不再注入或检索。当前对话中已经出现的内容仍属于对话历史。</p>
        </> : tab === "pet" ? <PetModuleEditor profile={draft} onChange={pet=>setDraft(p=>({...p,pet}))} busy={busy} run={run}/> : <>
          <label className="field">{ui("记忆范围", "Memory scope")}<select className="input" aria-label={ui("记忆范围", "Memory scope")} value={scope} disabled={busy} onChange={event => {
            setScope(event.target.value as MemoryScope); setMemories([]); setMemory(""); setEditing(null); setRemoving(null); setError(""); setStatus("");
          }}><option value="chat">Chat</option><option value="work">Work</option><option value="legacy">{ui("旧记忆", "Legacy memories")}</option></select></label>
          <p className="agent-profile-note">{scope === "legacy" ? "这些记忆来自升级前的共享记录，仅在这里查看和管理。" : "手动添加的记忆适用于此模式。在会话中说“记住……”保存的内容随该会话使用，也可通过 @ 引用。"}</p>
          {(scope !== "legacy" || editing) && <>
            <label className="field">{editing ? ui("编辑记忆", "Edit memory") : ui("添加记忆", "Add memory")}<textarea className="textarea" aria-label={ui("记忆内容", "Memory content")} rows={3} maxLength={2000} value={memory} disabled={busy} onChange={e => setMemory(e.target.value)}/></label>
            <div className="agent-memory-actions"><button className="btn btn-sm btn-soft" disabled={busy || !memory.trim()} onClick={() => void run(async () => {
              if (editing) await editMemory(editing, memory, scope); else if (scope !== "legacy") await saveMemory(memory, scope);
              setMemory(""); setEditing(null); setMemories(await listMemory(scope)); setStatus("记忆已保存");
            })}>{editing ? ui("保存记忆", "Save memory") : ui("添加记忆", "Add memory")}</button>{editing && <button className="btn btn-sm" disabled={busy} onClick={() => { setEditing(null); setMemory(""); }}>{ui("取消编辑", "Cancel editing")}</button>}</div>
          </>}
          <div className="agent-memory-list">{!memories.length && <p>{ui("暂无已保存的记忆", "No saved memories")}</p>}{memories.map(m => <article key={m.id}><p>{m.content}</p><div className="agent-memory-actions">
            <button className="btn btn-sm btn-ghost" disabled={busy} aria-label={`编辑记忆 ${m.content.slice(0, 20)}`} onClick={() => { setEditing(m.id); setMemory(m.content); setRemoving(null); }}>{ui("编辑", "Edit")}</button>
            {removing === m.id ? <><button className="btn btn-sm btn-danger" disabled={busy} onClick={() => void run(async () => { await deleteMemory(m.id, scope); setMemories(rows => rows.filter(r => r.id !== m.id)); setRemoving(null); if (editing === m.id) { setEditing(null); setMemory(""); } setStatus("记忆已删除"); })}>{ui("确认删除", "Confirm deletion")}</button><button className="btn btn-sm" disabled={busy} onClick={() => setRemoving(null)}>{ui("取消", "Cancel")}</button></> : <button className="btn btn-sm btn-ghost" disabled={busy} aria-label={`删除记忆 ${m.content.slice(0, 20)}`} onClick={() => setRemoving(m.id)}>{ui("删除", "Delete")}</button>}
          </div></article>)}</div>
        </>}
        {error && <p role="alert">{error}</p>}{status && <p role="status">{status}</p>}
      </div>
      <footer>{tab !== "memory" && <><button className="btn btn-ghost" disabled={busy} onClick={() => setDraft({ ...DEFAULT_AGENT_PROFILE })}>{ui("恢复默认设置", "Restore defaults")}</button><button className="btn btn-primary" disabled={busy || !draft.name.trim()} onClick={() => void run(async () => { await saveAgentProfile(draft); setStatus("助手设置已保存"); })}>{busy ? ui("处理中…", "Working…") : ui("保存设置", "Save settings")}</button></>}<button className="btn" disabled={busy} onClick={close}>{ui("关闭", "Close")}</button></footer>
    </div>
  </div>, document.body);
}

import { useLocale } from "../lib/locale";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as db from "../lib/db";
import type { MemoryOrigin, MemoryRow, MemoryScope } from "../lib/db";
import { DEFAULT_AGENT_PROFILE, importAgentAvatar, saveAgentProfile, type AgentProfile } from "../lib/agentProfile";
import {
  canShareRemotely,
  createMemoryShareMeta,
  isMemoryShareValid,
  isSensitiveMemoryText,
  MEMORY_CATEGORIES,
  MEMORY_PAGE_SIZE,
  useAgentPermissions,
  type RemoteTarget,
} from "../lib/agentPermissions";
import { providerName, isAgentProvider } from "../lib/agentProviders";
import { Icon } from "../lib/icons";
import type { AgentMode } from "../lib/agentWork";
import { PetModuleEditor } from "./PetModuleEditor";

export type AgentProfileTab = "profile" | "pet" | "memory";

const ORIGIN_LABELS: Record<MemoryOrigin, string> = {
  manual: "手动添加",
  session: "会话确认",
  derived: "派生记录",
};

export function AgentProfileSettings({
  profile,
  mode = "chat",
  initialTab = "profile",
  activeTarget,
  onOpenPermissionsSettings,
  onClose,
}: {
  profile: AgentProfile;
  mode?: AgentMode;
  initialTab?: AgentProfileTab;
  activeTarget?: RemoteTarget & { modelName?: string };
  onOpenPermissionsSettings?: () => void;
  onClose: () => void;
}) {
  const { t: ui } = useLocale();
  const [draft, setDraft] = useState({ ...profile });
  const [tab, setTab] = useState<AgentProfileTab>(initialTab);
  const { permissions } = useAgentPermissions();
  const [scope, setScope] = useState<MemoryScope>(mode);
  const [memories, setMemories] = useState<MemoryRow[]>([]);
  const [totalMemories, setTotalMemories] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("全部");
  const [originFilter, setOriginFilter] = useState<"" | MemoryOrigin>("");
  const [shareFilter, setShareFilter] = useState<"" | "local" | "remote" | "sensitive">("");
  const [memory, setMemory] = useState("");
  const [memoryCategory, setMemoryCategory] = useState<string>("通用");
  const [editingOriginCategory, setEditingOriginCategory] = useState<string>("通用");
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [confirmShareId, setConfirmShareId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const dialog = useRef<HTMLDivElement>(null);
  const lock = useRef(false);
  const close = () => { if (!lock.current) onClose(); };
  const target: RemoteTarget | undefined = activeTarget?.provider && activeTarget?.model
    ? { provider: activeTarget.provider, model: activeTarget.model, ...(activeTarget.configId ? { configId: activeTarget.configId } : {}) }
    : undefined;
  const targetDisplay = activeTarget
    ? `${isAgentProvider(activeTarget.provider) ? providerName(activeTarget.provider) : activeTarget.provider} · ${activeTarget.modelName || activeTarget.model}`
    : ui("未选择远程模型", "No remote model selected");

  const run = async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(""); setStatus("");
    try { await fn(); } catch (e) { setError(String(e)); }
    finally { lock.current = false; setBusy(false); }
  };

  const fetchMemoryPage = async (targetPage: number) => {
    let pageFn: typeof db.listMemoryPage | undefined;
    try {
      if ("listMemoryPage" in db && typeof db.listMemoryPage === "function") pageFn = db.listMemoryPage;
    } catch { /* mocked db without listMemoryPage */ }
    if (pageFn) {
      return pageFn({
        scope,
        query,
        category: categoryFilter,
        origin: originFilter,
        shareState: shareFilter,
        isShareValid: (row) => isMemoryShareValid(row, permissions, target),
        page: targetPage,
        pageSize: MEMORY_PAGE_SIZE,
      });
    }
    const all = await db.listMemory(scope);
    const terms = query.normalize("NFKC").trim().toLowerCase().split(/\s+/u).filter(Boolean);
    const filtered = all.filter((row) => {
      if (categoryFilter !== "全部" && (row.category ?? "通用") !== categoryFilter) return false;
      const origin: MemoryOrigin = row.origin ?? (row.source_session_id ? "session" : "manual");
      if (originFilter && origin !== originFilter) return false;
      const sensitive = isSensitiveMemoryText(row.content);
      const sharedValid = !!row.share_remote && !sensitive && isMemoryShareValid(row, permissions, target);
      if (shareFilter === "sensitive" && !sensitive) return false;
      if (shareFilter === "remote" && !sharedValid) return false;
      if (shareFilter === "local" && sharedValid) return false;
      if (terms.length && !terms.every((t) => row.content.normalize("NFKC").toLowerCase().includes(t))) return false;
      return true;
    });
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / MEMORY_PAGE_SIZE));
    const clamped = Math.max(1, Math.min(targetPage, totalPages));
    const start = (clamped - 1) * MEMORY_PAGE_SIZE;
    return { items: filtered.slice(start, start + MEMORY_PAGE_SIZE), total, page: clamped, pageSize: MEMORY_PAGE_SIZE, totalPages };
  };

  const reloadMemories = async (targetPage = page) => {
    const result = await fetchMemoryPage(targetPage);
    setMemories(result.items);
    setTotalMemories(result.total);
    setPage(result.page);
    setTotalPages(result.totalPages);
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
    void fetchMemoryPage(page)
      .then((result) => {
        if (!active) return;
        setMemories(result.items);
        setTotalMemories(result.total);
        setTotalPages(result.totalPages);
        if (result.page !== page) setPage(result.page);
      })
      .catch(() => {
        if (active) setError("记忆读取失败，请重新打开记忆页");
      });
    return () => { active = false; };
  }, [tab, scope, query, categoryFilter, originFilter, shareFilter, page, permissions, target?.provider, target?.model, target?.configId]);

  const memoryRemoteReady = draft.memoryEnabled && canShareRemotely(permissions, "memory", target);

  return createPortal(<div className="modal-mask show agent-profile-mask" onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div ref={dialog} className="modal agent-profile-dialog" role="dialog" aria-modal="true" aria-label={ui("助手设置", "Assistant settings")} tabIndex={-1}>
      <header><h3>{ui("助手设置", "Assistant settings")}</h3><button className="icon-btn agent-profile-close" aria-label={ui("关闭助手设置", "Close assistant settings")} disabled={busy} onClick={close}><Icon name="close" size={22}/></button></header>
      <div className="agent-profile-tabs" role="group" aria-label={ui("助手设置页面", "Assistant settings pages")}>
        <button aria-pressed={tab === "profile"} disabled={busy} onClick={() => setTab("profile")}>{ui("名字与形象", "Name and appearance")}</button>
        <button aria-pressed={tab === "pet"} disabled={busy} onClick={() => setTab("pet")}>{ui("桌宠模组", "Desktop pet")}</button>
        <button aria-pressed={tab === "memory"} disabled={busy} onClick={() => setTab("memory")}>{ui("记忆管理", "Memory")}</button>
        {onOpenPermissionsSettings && (
          <button type="button" disabled={busy} onClick={() => { onClose(); onOpenPermissionsSettings(); }}>
            {ui("权限（设置）→", "Permissions (Settings) →")}
          </button>
        )}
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
          <p className="agent-profile-note">关闭记忆后保留已存内容，后续请求不再注入或检索。业务资料是否发往远程模型请在「设置 → Agent 助手权限与隐私」中独立管理。</p>
        </> : tab === "pet" ? <PetModuleEditor profile={draft} onChange={pet=>setDraft(p=>({...p,pet}))} busy={busy} run={run}/> : <>
          <div className="agent-memory-filters">
            <label className="field">{ui("记忆范围", "Memory scope")}<select className="input" aria-label={ui("记忆范围", "Memory scope")} value={scope} disabled={busy} onChange={event => {
              setScope(event.target.value as MemoryScope); setPage(1); setMemories([]); setMemory(""); setEditing(null); setRemoving(null); setConfirmShareId(null); setError(""); setStatus("");
            }}><option value="chat">Chat</option><option value="work">Work</option><option value="legacy">{ui("旧记忆", "Legacy memories")}</option></select></label>
            <label className="field">{ui("分类", "Category")}<select className="input" aria-label={ui("记忆分类筛选", "Filter by category")} value={categoryFilter} disabled={busy} onChange={e => { setCategoryFilter(e.target.value); setPage(1); }}>
              <option value="全部">{ui("全部分类", "All categories")}</option>
              {MEMORY_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select></label>
            <label className="field">{ui("来源", "Origin")}<select className="input" aria-label={ui("记忆来源筛选", "Filter by origin")} value={originFilter} disabled={busy} onChange={e => { setOriginFilter(e.target.value as "" | MemoryOrigin); setPage(1); }}>
              <option value="">{ui("全部来源", "All origins")}</option>
              <option value="manual">{ORIGIN_LABELS.manual}</option>
              <option value="session">{ORIGIN_LABELS.session}</option>
              <option value="derived">{ORIGIN_LABELS.derived}</option>
            </select></label>
            <label className="field">{ui("共享状态", "Share state")}<select className="input" aria-label={ui("记忆共享状态筛选", "Filter by sharing state")} value={shareFilter} disabled={busy} onChange={e => { setShareFilter(e.target.value as "" | "local" | "remote" | "sensitive"); setPage(1); }}>
              <option value="">{ui("全部状态", "All states")}</option>
              <option value="local">{ui("仅本机", "Local only")}</option>
              <option value="remote">{ui("已授权远程", "Authorized remote")}</option>
              <option value="sensitive">{ui("敏感拦截", "Sensitive blocked")}</option>
            </select></label>
          </div>
          <label className="field">
            <input className="input" aria-label={ui("搜索记忆", "Search memories")} placeholder={ui("按关键词检索当前范围全部记忆…", "Search all memories in this scope…")} value={query} disabled={busy} onChange={e => { setQuery(e.target.value); setPage(1); }} />
          </label>
          <p className="agent-profile-note">
            {scope === "legacy"
              ? "这些记忆来自升级前的共享记录，仅在这里查看和管理，不参与远程模型自动外发。"
              : "手动添加的记忆适用于此模式；会话中保存的记忆可在删会话时独立保留。远程外发需先在「数据与权限」开启记忆远程共享，并在此逐条确认；编辑正文会自动撤销旧外发授权。"}
          </p>
          {(scope !== "legacy" || editing) && <>
            <div className="agent-memory-editor-row">
              <label className="field" style={{ flex: 1 }}>{editing ? ui("编辑记忆", "Edit memory") : ui("添加记忆", "Add memory")}<textarea className="textarea" aria-label={ui("记忆内容", "Memory content")} rows={3} maxLength={2000} value={memory} disabled={busy} onChange={e => setMemory(e.target.value)}/></label>
              <label className="field" style={{ width: 120 }}>{ui("归属分类", "Category")}<select className="input" aria-label={ui("记忆归属分类", "Memory category")} value={memoryCategory} disabled={busy} onChange={e => setMemoryCategory(e.target.value)}>
                {MEMORY_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select></label>
            </div>
            <div className="agent-memory-actions"><button className="btn btn-sm btn-soft" disabled={busy || !memory.trim()} onClick={() => void run(async () => {
              if (editing) {
                const categoryChanged = memoryCategory !== editingOriginCategory || memoryCategory !== "通用";
                await (categoryChanged ? db.editMemory(editing, memory, scope, { category: memoryCategory }) : db.editMemory(editing, memory, scope));
              }
              else if (scope !== "legacy") await (memoryCategory !== "通用" ? db.saveMemory(memory, scope, undefined, { category: memoryCategory, origin: "manual" }) : db.saveMemory(memory, scope));
              setMemory(""); setMemoryCategory("通用"); setEditingOriginCategory("通用"); setEditing(null); await reloadMemories(1); setStatus("记忆已保存");
            })}>{editing ? ui("保存记忆", "Save memory") : ui("添加记忆", "Add memory")}</button>{editing && <button className="btn btn-sm" disabled={busy} onClick={() => { setEditing(null); setMemory(""); setMemoryCategory("通用"); setEditingOriginCategory("通用"); }}>{ui("取消编辑", "Cancel editing")}</button>}</div>
          </>}
          <div className="agent-memory-pager" role="navigation" aria-label={ui("记忆分页", "Memory pagination")}>
            <small>{ui(`共 ${totalMemories} 条 · 第 ${page} / ${totalPages} 页`, `${totalMemories} total · Page ${page} of ${totalPages}`)}</small>
            <div className="agent-memory-actions">
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy || page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>{ui("上一页", "Previous")}</button>
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy || page >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>{ui("下一页", "Next")}</button>
            </div>
          </div>
          <div className="agent-memory-list">{!memories.length && <p>{ui("暂无匹配的记忆", "No matching memories")}</p>}{memories.map(m => {
            const origin: MemoryOrigin = m.origin ?? (m.source_session_id ? "session" : "manual");
            const sensitive = isSensitiveMemoryText(m.content);
            const shareValid = isMemoryShareValid(m, permissions, target);
            const shareStale = !!m.share_remote && !shareValid && !sensitive;
            return <article key={m.id}>
              <div className="agent-memory-meta">
                <span className="tag tag-soft">{m.category || "通用"}</span>
                <span className="tag tag-soft">{ORIGIN_LABELS[origin]}{origin === "session" && !m.source_session_id ? "（独立保留）" : ""}</span>
                {sensitive ? <span className="tag tag-overdue">{ui("敏感拦截 · 仅本机", "Sensitive · Local only")}</span>
                  : shareValid ? <span className="tag tag-income">{ui("已授权远程共享", "Remote shared")}</span>
                  : shareStale ? <span className="tag tag-soft">{ui("共享已失效（需重新确认）", "Share expired")}</span>
                  : <span className="tag tag-soft">{ui("仅本机", "Local only")}</span>}
              </div>
              <p>{m.content}</p>
              <div className="agent-memory-actions">
                <button className="btn btn-sm btn-ghost" disabled={busy} aria-label={`编辑记忆 ${m.content.slice(0, 20)}`} onClick={() => { const origCat = m.category || "通用"; setEditing(m.id); setMemory(m.content); setMemoryCategory(origCat); setEditingOriginCategory(origCat); setRemoving(null); setConfirmShareId(null); }}>{ui("编辑", "Edit")}</button>
                {scope !== "legacy" && !sensitive && (
                  shareValid ? (
                    <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => void run(async () => {
                      await db.setMemoryRemoteShare(m.id, scope, false, null);
                      await reloadMemories(page);
                      setStatus("已撤销该条记忆的远程共享");
                    })}>{ui("撤回远程共享", "Revoke share")}</button>
                  ) : confirmShareId === m.id ? (
                    <>
                      <button className="btn btn-sm btn-primary" disabled={busy || !target || !memoryRemoteReady} onClick={() => void run(async () => {
                        if (!target) throw Error("请先在模型选择器中选定远程模型");
                        const meta = createMemoryShareMeta(m.content, permissions, target);
                        await db.setMemoryRemoteShare(m.id, scope, true, JSON.stringify(meta));
                        setConfirmShareId(null);
                        await reloadMemories(page);
                        setStatus(`已授权向 ${targetDisplay} 共享该条记忆`);
                      })}>{ui("确认共享给当前模型", "Confirm share")}</button>
                      <button className="btn btn-sm" disabled={busy} onClick={() => setConfirmShareId(null)}>{ui("取消", "Cancel")}</button>
                    </>
                  ) : (
                    <button className="btn btn-sm btn-ghost" disabled={busy || !memoryRemoteReady} title={!memoryRemoteReady ? ui("请先启用长期记忆并在「数据与权限」中开启记忆远程共享", "Enable memory and remote memory sharing in Data & permissions first") : undefined} onClick={() => { setConfirmShareId(m.id); setRemoving(null); }}>
                      {ui("允许远程共享", "Allow remote share")}
                    </button>
                  )
                )}
                {removing === m.id ? <><button className="btn btn-sm btn-danger" disabled={busy} onClick={() => void run(async () => {
                  await db.deleteMemory(m.id, scope);
                  setRemoving(null);
                  if (editing === m.id) { setEditing(null); setMemory(""); }
                  let hasPage = false;
                  try { hasPage = "listMemoryPage" in db && typeof db.listMemoryPage === "function"; } catch { hasPage = false; }
                  if (hasPage) await reloadMemories(page);
                  else { setMemories(rows => rows.filter(r => r.id !== m.id)); setTotalMemories(n => Math.max(0, n - 1)); }
                  setStatus("记忆已删除");
                })}>{ui("确认删除", "Confirm deletion")}</button><button className="btn btn-sm" disabled={busy} onClick={() => setRemoving(null)}>{ui("取消", "Cancel")}</button></> : <button className="btn btn-sm btn-ghost" disabled={busy} aria-label={`删除记忆 ${m.content.slice(0, 20)}`} onClick={() => { setRemoving(m.id); setConfirmShareId(null); }}>{ui("删除", "Delete")}</button>}
              </div>
            </article>;
          })}</div>
        </>}
        {error && <p role="alert">{error}</p>}{status && <p role="status">{status}</p>}
      </div>
      <footer>{tab !== "memory" && <><button className="btn btn-ghost" disabled={busy} onClick={() => setDraft({ ...DEFAULT_AGENT_PROFILE })}>{ui("恢复默认设置", "Restore defaults")}</button><button className="btn btn-primary" disabled={busy || !draft.name.trim()} onClick={() => void run(async () => { await saveAgentProfile(draft); setStatus("助手设置已保存"); })}>{busy ? ui("处理中…", "Working…") : ui("保存设置", "Save settings")}</button></>}<button className="btn" disabled={busy} onClick={close}>{ui("关闭", "Close")}</button></footer>
    </div>
  </div>, document.body);
}

import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Icon } from "../lib/icons";
import type { Workspace } from "../lib/agentConversation";

const KEY = "wb_agent_recent_workspaces";
type Permission = "ask" | "assist" | "workspace";
type Grant = Workspace & { permission: Permission };
type RecordState = "active" | "archived";
type WorkspaceRecord = { path: string; state: RecordState };
const connected = new Map<string, Grant>();
const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path;
const pathKey = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const permissions = [
  { value: "ask", name: "请求批准", detail: "每次列出目录、读取文件或保存成果前询问" },
  { value: "assist", name: "帮我批准", detail: "自动读取已选目录；保存新成果前询问" },
  { value: "workspace", name: "工作区内自动", detail: "自动读取和保存新成果，仅限此目录" },
] as const;

function readRecords(): WorkspaceRecord[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    const records = new Map<string, WorkspaceRecord>();
    for (const value of raw) {
      const item = typeof value === "string" ? { path: value, state: "active" } : value;
      if (typeof item?.path === "string" && item.path.trim() &&
          ["active", "archived"].includes(item.state)) {
        records.set(pathKey(item.path), item);
      }
    }
    return [...records.values()];
  } catch { return []; }
}

function setRecord(path: string, state: RecordState | "deleted") {
  const records = readRecords().filter(record => pathKey(record.path) !== pathKey(path));
  if (state !== "deleted") records.unshift({ path, state });
  localStorage.setItem(KEY, JSON.stringify(records));
  return records;
}

function referenceable(workspace?: Workspace) {
  return workspace && readRecords().some(record =>
    pathKey(record.path) === pathKey(workspace.path) && record.state === "active");
}

export function activeWorkspace(workspace?: Workspace): Grant | undefined {
  if (!workspace || !referenceable(workspace)) return;
  const grant = connected.get(pathKey(workspace.path));
  if (grant?.id === workspace.id) return grant;
}

export function AgentWorkspacePicker({ workspace, disabled, change, onBusyChange }: {
  workspace?: Workspace; disabled: boolean; change: (workspace?: Workspace) => Promise<void>; onBusyChange: (busy: boolean) => void;
}) {
  const [open, setOpen] = useState<"folders" | "permissions" | null>(null), [query, setQuery] = useState("");
  const [records, setRecords] = useState(readRecords), [archived, setArchived] = useState(false);
  const [manage, setManage] = useState<string>(), [confirm, setConfirm] = useState<"archived" | "deleted">();
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const permissionTrigger = useRef<HTMLButtonElement>(null), search = useRef<HTMLInputElement>(null), lock = useRef(false);
  const selected = referenceable(workspace) ? workspace : undefined;
  const grant = activeWorkspace(selected);
  const permission = permissions.find(item => item.value === (grant?.permission ?? "assist"))!;
  const close = () => { setOpen(null); setError(""); setManage(undefined); setConfirm(undefined); };
  const focusTrigger = () => (open === "permissions" ? permissionTrigger : trigger).current?.focus();
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!lock.current && !root.current?.contains(e.target as Node)) close(); };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); e.stopPropagation();
      if (!lock.current) {
        if (confirm) setConfirm(undefined);
        else { close(); (open === "permissions" ? permissionTrigger : trigger).current?.focus(); }
      }
    };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape, true); };
  }, [open, confirm]);

  const act = async (message: string, run: () => Promise<void>) => {
    if (lock.current || disabled) return;
    lock.current = true; setBusy(true); onBusyChange(true); setError("");
    try { await run(); }
    catch (e) { setError(message + "：" + String(e)); }
    finally { lock.current = false; setBusy(false); onBusyChange(false); }
  };

  const choose = (path?: string, disconnect = false) => act("工作区未更改", async () => {
    const value = disconnect ? undefined : (path && connected.get(pathKey(path))) || await invoke<Grant | null>("agent_workspace_pick");
    if (value === null) return;
    if (value) {
      const key = pathKey(value.path);
      if (readRecords().some(record => pathKey(record.path) === key && record.state === "archived")) {
        await invoke("agent_workspace_revoke", { workspaceId: value.id });
        throw Error("请先在「已归档」中恢复此工作区");
      }
      const next = { ...value, permission: value.permission ?? "assist" };
      setRecords(setRecord(next.path, "active"));
      if (next.id !== selected?.id) await change({ id: next.id, path: next.path });
      connected.set(key, next);
    } else if (workspace) await change();
    close(); focusTrigger();
  });

  const updateRecord = (path: string, state: RecordState | "deleted") => act("工作区未更新", async () => {
    const key = pathKey(path);
    if (state !== "active") {
      const id = connected.get(key)?.id || (workspace && pathKey(workspace.path) === key ? workspace.id : undefined);
      if (id) await invoke("agent_workspace_revoke", { workspaceId: id });
      connected.delete(key);
      if (workspace && pathKey(workspace.path) === key) await change();
    }
    setRecords(setRecord(path, state));
    setManage(undefined); setConfirm(undefined);
    search.current?.focus();
  });

  const changePermission = (value: Permission) => act("权限未更改", async () => {
    if (!grant) return;
    if (!await invoke<boolean>("agent_workspace_permission", { workspaceId: grant.id, permission: value })) return;
    connected.set(pathKey(grant.path), { ...grant, permission: value });
    close(); focusTrigger();
  });

  const paths = records.filter(record => record.state === (archived ? "archived" : "active")
    && record.path.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  return <div className="agent-workspace-picker" ref={root} onBlur={e => { if (!lock.current && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close(); }}>
    <span className="agent-workspace-host"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="4" y="3" width="16" height="13" rx="2"/><path d="m4 16-2 4h20l-2-4"/></svg>此计算机</span>
    <button ref={permissionTrigger} type="button" className="agent-workspace-trigger agent-workspace-permission" disabled={disabled || busy || !grant}
      aria-label={"工作区权限：" + (grant ? permission.name : "未连接")} aria-expanded={open === "permissions"}
      title={grant ? "更改当前工作区权限" : "连接工作区后可更改权限"}
      onClick={() => { if (open === "permissions") close(); else { close(); setOpen("permissions"); } }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M12 3 4.5 6v5c0 4 2.8 7.5 7.5 10 4.7-2.5 7.5-6 7.5-10V6L12 3Z"/><path d="m9 12 2 2 4-4"/></svg>
      <span>{grant ? permission.name : "未连接"}</span><span className="agent-menu-chevron" aria-hidden="true"><Icon name="chevron-down" size={14}/></span>
    </button>
    <button ref={trigger} className="agent-workspace-trigger" disabled={disabled || busy} aria-label="选择工作区" aria-expanded={open === "folders"}
      title={selected?.path || "连接本地文件夹"}
      onClick={() => { if (open === "folders") close(); else { close(); setOpen("folders"); setRecords(readRecords()); setArchived(false); setQuery(""); requestAnimationFrame(() => search.current?.focus()); } }}>
      <Icon name="folder" size={16}/><span>{selected ? folderName(selected.path) : "选择工作区"}</span><span className="agent-menu-chevron" aria-hidden="true"><Icon name="chevron-down" size={14}/></span>
    </button>
    {open === "folders" && <section className="agent-workspace-menu" role="dialog" aria-label="工作区" aria-busy={busy}>
      <input className="input" ref={search} aria-label="搜索工作区" placeholder="搜索工作区" value={query} onChange={e => setQuery(e.target.value)}/>
      <div className="agent-workspace-tabs" role="group" aria-label="工作区列表">
        <button aria-pressed={!archived} onClick={() => { setArchived(false); setManage(undefined); setConfirm(undefined); }}>最近</button>
        <button aria-pressed={archived} onClick={() => { setArchived(true); setManage(undefined); setConfirm(undefined); }}>已归档</button>
      </div>
      <div className="agent-workspace-recents">{paths.map(({ path }) => {
        const key = pathKey(path);
        const isSelected = !!selected && pathKey(selected.path) === key;
        const isManaged = manage === key;
        return <div className="agent-workspace-record" key={key}>
          <div className="agent-workspace-row">
            {archived ? <div className="agent-workspace-choice"><Icon name="folder" size={17}/><span><strong>{folderName(path)}</strong><small>{path}</small></span></div>
              : <button type="button" className="agent-workspace-choice" disabled={disabled || busy} title={path} aria-pressed={isSelected} onClick={() => void choose(path)}>
                <Icon name="folder" size={17}/><span><strong>{folderName(path)}</strong><small>{path}</small></span>
                {isSelected && grant ? <Icon name="check" size={15}/> : !connected.has(key) && <small title="重新选择文件夹以授权访问">连接</small>}
              </button>}
            <button className="agent-workspace-more" aria-label={"管理工作区 " + folderName(path)} aria-expanded={isManaged}
              title="管理工作区" disabled={busy} onClick={() => { setManage(isManaged ? undefined : key); setConfirm(undefined); }}>⋯</button>
          </div>
          {isManaged && <div className="agent-workspace-management">
            {confirm ? <>
              <p>{confirm === "archived" ? "归档后断开访问，可在「已归档」恢复。" : "仅删除工作台里的记录并撤销访问。磁盘文件和会话保留。"}</p>
              <button onClick={() => setConfirm(undefined)}>取消</button>
              <button disabled={busy} data-danger={confirm === "deleted"} onClick={() => void updateRecord(path, confirm)}>{confirm === "archived" ? "确认归档" : "确认删除"}</button>
            </> : <>
              <button disabled={busy} onClick={() => archived ? void updateRecord(path, "active") : setConfirm("archived")}>{archived ? "恢复工作区" : "归档工作区"}</button>
              <button disabled={busy} data-danger="true" onClick={() => setConfirm("deleted")}>删除工作区</button>
            </>}
          </div>}
        </div>;
      })}{!paths.length && <p className="agent-picker-empty">{query ? "没有匹配的工作区" : archived ? "暂无已归档工作区" : "暂无最近工作区"}</p>}</div>
      <div className="agent-workspace-menu-footer">
        <button disabled={disabled || busy} onClick={() => void choose()}><Icon name="plus" size={17}/>选择文件夹…</button>
        <button disabled={disabled || busy || !workspace} onClick={() => void choose(undefined, true)}><Icon name="close" size={17}/>不在工作区中工作</button>
      </div>
      {error && <p className="agent-picker-error" role="alert">{error}</p>}
    </section>}
    {open === "permissions" && grant && <section className="agent-workspace-menu agent-workspace-permission-menu" role="dialog" aria-label="工作区权限" aria-busy={busy}>
      <p className="agent-workspace-menu-label">Work 如何使用此工作区？</p>
      <div role="group" aria-label="批准模式">
        {permissions.map(item => <button type="button" className="agent-workspace-choice" key={item.value} disabled={busy}
          aria-pressed={item.value === permission.value} onClick={() => void changePermission(item.value)}>
          <span><strong>{item.name}</strong><small>{item.detail}</small></span>
          {item.value === permission.value && <Icon name="check" size={16}/>}
        </button>)}
      </div>
      <p className="agent-workspace-menu-label">权限仅用于这个文件夹，重新授权后恢复默认模式。文件内容可能随任务发给当前 AI 服务商。</p>
      {error && <p className="agent-picker-error" role="alert">{error}</p>}
    </section>}
  </div>;
}

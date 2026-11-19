import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { editSession, importDeepSeekSessions, listSessions, removeSessions, subscribeSessionChanges, type AgentSessionSummary } from "../lib/agentConversation";
import { DEEPSEEK_ARCHIVE_LIMIT, DEEPSEEK_IMPORT_BATCH, importedDeepSeekId, type DeepSeekImportItem, type DeepSeekImportReply, type DeepSeekImportRequest } from "../lib/deepseekChatArchive";
import { Icon } from "../lib/icons";

export interface DeepSeekLibraryOptions {
  tab: "import" | "sources";
  onPick?: (session: AgentSessionSummary) => void;
  picked?: readonly string[];
  referenceLimitReached?: boolean;
}

export function DeepSeekImportDialog({ options, onClose }: { options: DeepSeekLibraryOptions; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const worker = useRef<Worker | null>(null);
  const lock = useRef(false);
  const [file, setFile] = useState<File>();
  const [items, setItems] = useState<DeepSeekImportItem[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [imported, setImported] = useState<AgentSessionSummary[]>([]);
  const [tab, setTab] = useState(options.tab);
  const [query, setQuery] = useState("");
  const [pendingRemoval, setPendingRemoval] = useState<AgentSessionSummary>();
  const [rename, setRename] = useState<{ id: string; title: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const desktop = isTauri();
  const refresh = async () => setImported((await listSessions()).filter(session => session.origin === "deepseek-web"));

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    let active = true, revision = 0;
    const reload = () => {
      const current = ++revision;
      void listSessions().then(sessions => {
        if (active && current === revision) setImported(sessions.filter(session => session.origin === "deepseek-web"));
      }).catch(() => { if (active && current === revision) setError("暂时无法读取已导入的会话"); });
    };
    const unsubscribe = subscribeSessionChanges(reload);
    reload();
    return () => { active = false; unsubscribe(); worker.current?.terminate(); element?.close(); };
  }, []);
  const close = () => { if (!lock.current) onClose(); };
  const run = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(""); setStatus("");
    try { await action(); }
    catch (reason) { setError(String(reason instanceof Error ? reason.message : reason)); }
    finally { lock.current = false; setBusy(false); }
  };
  const parse = (request: DeepSeekImportRequest) => new Promise<DeepSeekImportReply>((resolve, reject) => {
    const instance = new Worker(new URL("../lib/deepseekChatImport.worker.ts", import.meta.url), { type: "module" });
    worker.current = instance;
    const done = () => { instance.terminate(); worker.current = null; };
    instance.onmessage = (event: MessageEvent<DeepSeekImportReply>) => {
      done();
      if ("error" in event.data) reject(Error(event.data.error));
      else resolve(event.data);
    };
    instance.onerror = () => { done(); reject(Error("无法读取 DeepSeek 导出包，请重新选择 ZIP")); };
    instance.postMessage(request);
  });
  const previewArchive = async (source: File) => {
    setFile(undefined); setItems([]); setSelected([]); setQuery("");
    if (source.size > DEEPSEEK_ARCHIVE_LIMIT) throw Error("导出 ZIP 的大小不得超过 128 MiB");
    const preview = await parse({ file: source });
    if (!("items" in preview)) throw Error("导出包预览失败");
    setItems(preview.items); setFile(source);
    setStatus(`找到 ${preview.items.length} 个会话${preview.skipped ? `，略过 ${preview.skipped} 个无效索引项` : ""}。`);
  };
  const pickArchive = () => {
    if (!desktop) {
      picker.current?.click();
      return;
    }
    void run(async () => {
      const filename = new Channel<string>();
      const name = new Promise<string>(resolve => { filename.onmessage = resolve; });
      const bytes = await invoke<ArrayBuffer>("agent_web_pick_archive", { filename });
      if (bytes.byteLength) await previewArchive(new File([bytes], await name, { type: "application/zip" }));
    });
  };
  const commit = () => void run(async () => {
    if (!file || !selected.length) return;
    const result = await parse({ file, ids: selected });
    if (!("sessions" in result)) throw Error("无法读取所选会话");
    const count = await importDeepSeekSessions(result.sessions);
    setSelected([]);
    const summary = `已导入或更新 ${count} 个会话${result.sessions.length > count ? `，${result.sessions.length - count} 个已存在` : ""}${result.skipped ? `，${result.skipped} 个正文无法导入` : ""}。`;
    setStatus(summary);
    void refresh().catch(() => setError("已保存会话，列表刷新失败。重新打开即可查看。"));
  });
  const known = new Map(imported.map(row => [row.id, row.updated]));
  const matches = (title: string) => title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const rows = tab === "import" ? items.filter(item => matches(item.title)) : imported.filter(item => matches(item.title));
  const updateSource = (id: string, patch: { title?: string; pinned?: boolean }) => void run(async () => {
    const updated = await editSession(id, patch);
    setImported(current => current.map(item => item.id === id ? {
      ...item, title: updated.title, pinned: updated.pinned,
    } : item).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated - a.updated));
    setRename(undefined);
    setStatus(patch.title === undefined ? patch.pinned ? "已置顶。" : "已取消置顶。" : "名称已保存。");
  });

  return createPortal(<dialog className="modal agent-profile-dialog agent-import-dialog" ref={dialog} aria-label="DeepSeek 官网引用库"
    onCancel={e => { e.preventDefault(); close(); }} onClick={e => { if (e.target === e.currentTarget) {
      const bounds = e.currentTarget.getBoundingClientRect();
      if (e.clientX < bounds.left || e.clientX > bounds.right || e.clientY < bounds.top || e.clientY > bounds.bottom) close();
    } }}>
    <header><h3>DeepSeek 官网引用库</h3><button type="button" className="icon-btn agent-profile-close" onClick={close} disabled={busy}
      aria-label="关闭官网引用库"><Icon name="close" size={20}/></button></header>
    <div className="agent-profile-tabs" role="group" aria-label="官网对话管理">
      <button type="button" aria-pressed={tab === "import"} disabled={busy} onClick={() => { setTab("import"); setQuery(""); setPendingRemoval(undefined); setRename(undefined); }}>导入 ZIP</button>
      <button type="button" aria-pressed={tab === "sources"} disabled={busy} onClick={() => { setTab("sources"); setQuery(""); }}>已导入</button>
    </div>
    <div className="agent-profile-body">
      {tab === "import" && <>
        <p className="agent-profile-note">应用内下载的官网对话会自动导入。也可以选择 ZIP 手动导入，再通过 @ 引用会话。</p>
        <div className="agent-import-picker">
          <button type="button" className="btn btn-soft btn-sm" onClick={pickArchive} disabled={busy}>
            <Icon name="folder" size={16}/>选择 ZIP 文件
          </button>
          <span className="agent-import-file" title={file?.name}>{file?.name ?? "未选择文件"}</span>
          {!desktop && <input ref={picker} type="file" hidden aria-label="选择导出 ZIP" accept=".zip,application/zip" disabled={busy} onChange={event => {
            const source = event.currentTarget.files?.[0]; event.currentTarget.value = "";
            if (source) void run(() => previewArchive(source));
          }}/>}
          {desktop && <button type="button" className="btn btn-ghost btn-sm" disabled={busy}
            onClick={() => void invoke("agent_web_open_downloads").catch(() => setError("无法打开工作台下载文件夹。"))}>下载文件夹</button>}
        </div>
        {file && <p className="agent-profile-note">已选择 {selected.length} / {DEEPSEEK_IMPORT_BATCH}</p>}
      </>}
      {tab === "sources" && options.referenceLimitReached && <p className="agent-profile-note">当前消息已达到会话引用上限。</p>}
      {(file || tab === "sources") && <>
        <input className="input" aria-label="搜索官网对话" placeholder="搜索官网对话" value={query} onChange={event => setQuery(event.target.value)} />
        {rows.length === 0 && <p className="agent-profile-note">没有匹配的官网对话。</p>}
        <ul className="agent-import-items">
          {tab === "import" ? (rows as DeepSeekImportItem[]).slice(0, 100).map(item => {
            const exists = (known.get(importedDeepSeekId(item.id)) ?? -1) >= item.updated && !selected.includes(item.id);
            const checked = selected.includes(item.id);
            return <li key={item.id}><label>
              <input type="checkbox" checked={checked} disabled={busy || exists || !checked && selected.length >= DEEPSEEK_IMPORT_BATCH}
                onChange={event => setSelected(current => event.target.checked ? [...current, item.id] : current.filter(id => id !== item.id))}/>
              <strong>{item.title}</strong><small>{exists ? "已导入" : new Date(item.updated).toLocaleDateString()}{!exists && item.messages !== undefined ? ` · ${item.messages} 条消息` : ""}</small>
            </label></li>;
          }) : (rows as AgentSessionSummary[]).slice(0, 100).map(item => <li className="agent-import-source" key={item.id}>
            {rename?.id === item.id ? <form onSubmit={event => { event.preventDefault(); updateSource(item.id, { title: rename.title }); }}>
              <input className="input" aria-label="官网会话名称" value={rename.title} maxLength={100} autoFocus
                onChange={event => setRename({ id: item.id, title: event.target.value })} disabled={busy}/>
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setRename(undefined)}>取消</button>
              <button className="btn btn-primary btn-sm" disabled={busy || !rename.title.trim()}>保存名称</button>
            </form> : <>
            <strong>{item.title}</strong><div className="agent-import-source-actions">
            {options.onPick && <button type="button" className="btn btn-soft btn-sm" aria-label={`引用 ${item.title}`}
              disabled={busy || options.referenceLimitReached || options.picked?.includes(item.id)}
              onClick={() => { options.onPick?.(item); close(); }}>引用</button>}
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy}
              aria-label={`重命名 ${item.title}`} onClick={() => { setPendingRemoval(undefined); setRename({ id: item.id, title: item.title }); }}>重命名</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy}
              aria-label={`${item.pinned ? "取消置顶" : "置顶"} ${item.title}`}
              onClick={() => updateSource(item.id, { pinned: !item.pinned })}>{item.pinned ? "取消置顶" : "置顶"}</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy}
              aria-label={`删除 ${item.title}`} onClick={() => { setRename(undefined); setPendingRemoval(item); }}>删除</button>
            </div></>}
          </li>)}
        </ul>
        {rows.length > 100 && <small className="agent-profile-note">显示前 100 个匹配项，可用标题搜索其余会话。</small>}
      </>}
      {pendingRemoval && tab === "sources" && <div className="agent-import-confirm">
        <p>删除工作台中的「{pendingRemoval.title}」？</p>
        <button type="button" className="btn btn-soft btn-sm" disabled={busy} onClick={() => setPendingRemoval(undefined)}>取消删除</button>
        <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => void run(async () => {
          await removeSessions([pendingRemoval.id]);
          setImported(current => current.filter(item => item.id !== pendingRemoval.id)); setPendingRemoval(undefined); setStatus("已删除本地引用来源。");
        })}>确认删除</button>
      </div>}
    </div>
    <footer>
      {error && <span role="alert">{error}</span>}
      {(busy || status) && <span role="status">{busy ? "正在处理…" : status}</span>}
      {tab === "import" && <button type="button" className="btn btn-primary" disabled={busy || !selected.length} onClick={commit}>导入所选</button>}
    </footer>
  </dialog>, document.body);
}

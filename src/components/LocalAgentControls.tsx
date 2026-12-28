import { useLocale } from "../lib/locale";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { DEFAULT_LOCAL_MODEL, LOCAL_CONTEXTS, LOCAL_CONTEXT_KEY, readLocalContext, type LocalContext, type LocalModel, type LocalModelStatus } from "../lib/localAgent";
import type { ChatMessage } from "../lib/agentConversation";

const modelChanged = "hourchord-local-model-changed";
const modelFilesChanged = "hourchord-local-model-files-changed";
const modelCatalogChanged = "hourchord-local-model-catalog-changed";
const selectedModelKey = "wb_local_agent_model";
const defaultCatalog = [DEFAULT_LOCAL_MODEL];
type ModelCommand = "download" | "pause" | "choose_directory" | "import" | "remove";
let volatilePreference: string | undefined;

function readModelPreference() {
  if (volatilePreference !== undefined) return volatilePreference;
  try { return localStorage.getItem(selectedModelKey); } catch { return null; }
}

function saveModelPreference(id: string) {
  try { localStorage.setItem(selectedModelKey, id); volatilePreference = undefined; }
  catch { volatilePreference = id; }
  window.dispatchEvent(new Event(modelChanged));
}

export function useLocalModel(enabled: boolean) {
  const [loadedCatalog, setCatalog] = useState<LocalModel[]>();
  const [selected, setSelected] = useState(readModelPreference);
  const catalog = loadedCatalog ?? defaultCatalog;
  const [statuses, setStatuses] = useState<Record<string, LocalModelStatus | undefined>>({});
  const [statusErrors, setStatusErrors] = useState<Record<string, string>>({});
  const [catalogError, setCatalogError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<Record<string, ModelCommand | undefined>>({});
  const usable = catalog.filter(({ id }) => statuses[id]?.ready && statuses[id]?.runtime && pending[id] !== "remove");
  const spec = usable.find(model => model.id === (selected ?? DEFAULT_LOCAL_MODEL.id));
  const selectionInFlight = useRef(false);
  const [selecting, setSelecting] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let revision = 0;
    const reload = () => {
      const request = ++revision;
      void invoke<LocalModel[]>("local_model_catalog").then(rows => {
        if (active && request === revision) { setCatalog(rows?.length ? rows : defaultCatalog); setCatalogError(""); }
      }).catch(cause => {
        if (active && request === revision) { setCatalog(previous => previous ?? defaultCatalog); setCatalogError(String(cause)); }
      });
    };
    const sync = () => setSelected(readModelPreference());
    reload();
    sync();
    window.addEventListener(modelCatalogChanged, reload);
    window.addEventListener(modelChanged, sync);
    window.addEventListener("storage", sync);
    return () => {
      active = false;
      window.removeEventListener(modelCatalogChanged, reload);
      window.removeEventListener(modelChanged, sync);
      window.removeEventListener("storage", sync);
    };
  }, [enabled]);
  const statusRequest = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++statusRequest.current;
    const rows = await Promise.allSettled(catalog.map(model => invoke<LocalModelStatus>("local_model_status", { modelId: model.id })));
    if (request !== statusRequest.current) return;
    const next: typeof statuses = {};
    const failures: typeof statusErrors = {};
    rows.forEach((row, i) => {
      const id = catalog[i].id;
      if (row.status === "fulfilled") next[id] = row.value ?? undefined;
      else failures[id] = String(row.reason);
    });
    setStatuses(next);
    setStatusErrors(failures);
  }, [catalog]);
  useEffect(() => {
    if (!enabled) return;
    const update = (event?: Event) => {
      if (event instanceof CustomEvent) {
        const removedId: string = event.detail;
        if (removedId.startsWith("custom-")) setCatalog(current => current?.filter(model => model.id !== removedId));
        setStatuses(current => {
          const removed = current[removedId];
          return removed ? { ...current, [removedId]: { ...removed, ready: false, busy: false, downloading: false, has_files: false, received: 0 } } : current;
        });
      }
      void refresh();
    };
    update();
    window.addEventListener(modelFilesChanged, update);
    return () => { statusRequest.current++; window.removeEventListener(modelFilesChanged, update); };
  }, [enabled, refresh]);
  const busy = Object.values(pending).some(Boolean) || Object.values(statuses).some(status => status?.busy);
  useEffect(() => {
    if (!enabled || !busy) return;
    const timer = window.setInterval(() => { void refresh(); }, 700);
    return () => window.clearInterval(timer);
  }, [enabled, refresh, busy]);
  const manage = async (command: ModelCommand, id = "directory") => {
    const operation = command !== "pause";
    let removedId: string | undefined;
    if (operation) setPending(active => ({ ...active, [id]: command }));
    setErrors(previous => ({ ...previous, [id]: "" }));
    try {
      const request = invoke(`local_model_${command}`, command === "choose_directory" ? undefined : { modelId: id });
      window.dispatchEvent(new Event(modelFilesChanged));
      await request;
      if (command === "choose_directory") window.dispatchEvent(new Event(modelCatalogChanged));
      if (command === "remove") {
        removedId = id;
        if ((readModelPreference() ?? DEFAULT_LOCAL_MODEL.id) === id) saveModelPreference("");
      }
    } catch (cause) { setErrors(previous => ({ ...previous, [id]: String(cause) })); }
    finally {
      if (operation) setPending(active => ({ ...active, [id]: undefined }));
      window.dispatchEvent(removedId ? new CustomEvent(modelFilesChanged, { detail: removedId }) : new Event(modelFilesChanged));
      if (removedId?.startsWith("custom-")) window.dispatchEvent(new Event(modelCatalogChanged));
    }
  };
  const select = async (id: string) => {
    if (selectionInFlight.current || !usable.some(model => model.id === id)) return false;
    selectionInFlight.current = true;
    setSelecting(true);
    try {
      await invoke("local_model_select", { modelId: id });
      saveModelPreference(id);
      return true;
    } finally {
      selectionInFlight.current = false;
      setSelecting(false);
    }
  };
  const importCustom = async (name: string) => {
    const model = await invoke<LocalModel | null>("local_model_import_custom", { name });
    if (!model) return false;
    setCatalog(current => [...(current ?? defaultCatalog).filter(row => row.id !== model.id), model]);
    window.dispatchEvent(new Event(modelCatalogChanged));
    return true;
  };
  return { catalog, usable, spec, select, selecting, statuses, pending, busy, catalogError, errors, statusErrors, manage, importCustom };
}

function LocalModelFiles({ spec, status, error, pending, directoryBusy, manage }: {
  spec: LocalModel; status?: LocalModelStatus; error?: string; pending?: ModelCommand; directoryBusy: boolean;
  manage: (command: ModelCommand, id: string) => Promise<void>;
}) {
  const { t: ui } = useLocale();
  const [remove, setRemove] = useState(false);
  const busy = !!pending || !!status?.busy;
  const received = status?.received ?? 0;
  const hasFiles = status?.has_files || status?.ready || received > 0;
  const downloading = !!status?.downloading;
  return <div className="agent-local-model-row" role="group" aria-label={spec.name}>
    <div className="agent-local-model-info">
      <strong>{spec.name}</strong>
      <small>{(spec.size / 1e9).toFixed(2)} GB</small>
      <small role="status">{downloading ? ui("下载中", "Downloading") : busy ? ui("正在处理", "Working")
        : spec.custom ? (status?.ready ? ui("自定义 · 已导入", "Custom · Imported") : ui("自定义", "Custom"))
        : status?.ready ? ui("已下载", "Downloaded") : received ? ui("可续传", "Can resume") : ui("未下载", "Not downloaded")}</small>
    </div>
    <div className="agent-local-buttons">
      {downloading && <button type="button" className="btn btn-soft btn-sm" onClick={() => void manage("pause", spec.id)}>{ui("暂停下载", "Pause download")}</button>}
      {remove && hasFiles && !busy ? <>
        <button type="button" className="btn btn-soft btn-sm" disabled={directoryBusy} onClick={() => { setRemove(false); void manage("remove", spec.id); }}>{ui("确认删除模型文件", "Confirm model removal")}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRemove(false)}>{ui("取消", "Cancel")}</button>
      </> : <>
        {!spec.custom && !busy && !status?.ready && <>
          <button type="button" className="btn btn-primary btn-sm" disabled={directoryBusy || !status?.runtime} onClick={() => void manage("download", spec.id)}>{received ? ui("继续下载", "Resume download") : ui("下载模型", "Download model")}</button>
          <button type="button" className="btn btn-soft btn-sm" disabled={directoryBusy || !status?.runtime} onClick={() => void manage("import", spec.id)}>{ui("离线导入", "Import offline")}</button>
        </>}
        {!busy && hasFiles && <button type="button" className="btn btn-ghost btn-sm" disabled={directoryBusy} onClick={() => setRemove(true)}>{spec.custom || status?.ready ? ui("卸载模型", "Remove model") : ui("清理下载", "Clear download")}</button>}
      </>}
    </div>
    {!status?.ready && (downloading || received > 0) && <div className="agent-local-download">
      <progress max={spec.size} value={received} aria-label={`${spec.name} ${ui("下载进度", "download progress")}`} />
      <small>{(received / 1e9).toFixed(2)} / {(spec.size / 1e9).toFixed(2)} GB</small>
    </div>}
    {error && <small className="agent-picker-error" role="alert">{error}</small>}
  </div>;
}

export const localContextChanged = "hourchord-local-context-changed";

export function LocalChangeConfirmation({ kind, current, next, cancel, confirm }: {
  kind: "model" | "context"; current: string; next: string; cancel: () => void; confirm: () => void;
}) {
  const { t: ui } = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const heading = useId();
  const modelChange = kind === "model";
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement as HTMLElement | null;
    if (element?.showModal) element.showModal();
    else element?.setAttribute("open", "");
    cancelButton.current?.focus({ preventScroll: true });
    return () => { element?.close?.(); previous?.focus({ preventScroll: true }); };
  }, []);
  return <dialog className="agent-continue-dialog agent-local-confirm" ref={dialog} aria-labelledby={heading} aria-describedby={`${heading}-values`}
    onCancel={event => { event.preventDefault(); cancel(); }}>
    <h2 id={heading}>{modelChange ? ui("确认切换本地型号？", "Switch local model?") : ui("确认更改上下文长度？", "Change context length?")}</h2>
    <dl id={`${heading}-values`}>
      <dt>{ui("当前", "Current")}</dt><dd>{current}</dd>
      <dt>{ui("切换为", "Change to")}</dt><dd>{next}</dd>
    </dl>
    <div className="agent-local-buttons">
      <button type="button" ref={cancelButton} className="btn btn-soft" onClick={cancel}>{ui("取消", "Cancel")}</button>
      <button type="button" className="btn btn-primary" onClick={confirm}>{modelChange ? ui("确认切换", "Switch model") : ui("确认更改", "Change length")}</button>
    </div>
  </dialog>;
}

export function LocalModelSettings({ showToast }: { showToast: (text: string) => void }) {
  const { catalog, usable, spec, select, selecting, statuses, pending, errors, statusErrors, busy, catalogError, manage, importCustom } = useLocalModel(true);
  const { t: ui } = useLocale();
  const [context, setContext] = useState(readLocalContext);
  const [customForm, setCustomForm] = useState(false);
  const [customName, setCustomName] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [change, setChange] = useState<{ kind: "model"; id: string } | { kind: "context"; value: LocalContext }>();
  const nextModel = change?.kind === "model" ? usable.find(item => item.id === change.id) : undefined;
  useEffect(() => {
    if (change?.kind === "model" && !nextModel) setChange(undefined);
  }, [change, nextModel]);
  const selectModel = async (id: string) => {
    try { await select(id); } catch (cause) { showToast(String(cause)); }
  };
  const updateContext = (value: LocalContext) => {
    try {
      localStorage.setItem(LOCAL_CONTEXT_KEY, String(value));
      setContext(value);
      window.dispatchEvent(new Event(localContextChanged));
    } catch { showToast(ui("本地上下文设置保存失败", "Could not save local context")); }
  };
  const addCustom = async () => {
    if (importing) return;
    setImporting(true);
    setImportError("");
    try {
      if (await importCustom(customName.trim())) {
        setCustomName("");
        setCustomForm(false);
      }
    } catch (cause) { setImportError(String(cause)); }
    finally { setImporting(false); }
  };
  const directory = catalog.map(item => statuses[item.id]).find(Boolean);
  const canChangeDirectory = !busy && !importing && catalog.every(item => {
    const status = statuses[item.id];
    return status && !status.has_files && !status.ready && !status.received;
  });
  return <div className="agent-local-model-content">
    <label className="agent-local-context-setting">{ui("本地型号", "Local model")}<select className="input" value={spec?.id ?? ""} disabled={selecting || !usable.length} onChange={event => {
      const id = event.target.value;
      if (id !== spec?.id && usable.some(item => item.id === id)) setChange({ kind: "model", id });
    }}>
      {!spec && <option value="" disabled>{usable.length ? ui("选择已下载型号", "Choose a downloaded model")
        : directory?.runtime === false ? ui("本地推理不可用", "Local inference unavailable") : ui("暂无已下载模型", "No downloaded models")}</option>}
      {usable.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <label className="agent-local-context-setting">{ui("本地上下文", "Local context")}<select className="input" value={context} onChange={event => {
      const value = LOCAL_CONTEXTS.find(size => size === Number(event.target.value));
      if (value && value !== context) setChange({ kind: "context", value });
    }}>
      {LOCAL_CONTEXTS.map(value => <option key={value} value={value}>{value / 1024}K{value === 4096 ? ui("（默认）", " (default)") : ""}</option>)}
    </select></label>
    {directory?.path && <div className="agent-local-directory"><span>{ui("存放路径", "Storage path")}</span><small className="agent-local-path" title={directory.path}>{directory.path}</small></div>}
    <div className="agent-local-storage">
      <button type="button" className="btn btn-soft btn-sm" disabled={!canChangeDirectory} onClick={() => void manage("choose_directory")}>{ui("更改位置", "Change location")}</button>
      {directory?.free != null && <small>{ui("可用", "Available")} {(directory.free / 1e9).toFixed(1)} GB</small>}
    </div>
    {directory && !directory.runtime && <small role="status">{ui("这个版本缺少本地推理组件。", "The local inference runtime is missing.")}</small>}
    {(catalogError || errors.directory) && <small className="agent-picker-error" role="alert">{catalogError || errors.directory}</small>}
    {!customForm ? <div><button type="button" className="btn btn-soft btn-sm" disabled={!directory?.runtime || !!pending.directory} onClick={() => setCustomForm(true)}>
      {ui("添加自定义模型", "Add custom model")}</button></div>
      : <form className="agent-local-buttons agent-local-custom" onSubmit={event => { event.preventDefault(); void addCustom(); }}>
        <input className="input" value={customName} maxLength={64} disabled={importing} onChange={event => setCustomName(event.target.value)}
          aria-label={ui("自定义本地模型名称", "Custom local model name")} placeholder={ui("模型名称（可选）", "Model name (optional)")} />
        <button type="submit" className="btn btn-primary btn-sm" disabled={importing || !!pending.directory}>{importing ? ui("正在导入…", "Importing…") : ui("选择 GGUF 文件", "Choose GGUF file")}</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={importing} onClick={() => { setCustomForm(false); setImportError(""); }}>{ui("取消", "Cancel")}</button>
      </form>}
    {importError && <small className="agent-picker-error" role="alert">{importError}</small>}
    <div className="agent-local-model-list">
      {catalog.map(item => <LocalModelFiles key={item.id} spec={item} status={statuses[item.id]} pending={pending[item.id]}
        error={errors[item.id] || statusErrors[item.id]} directoryBusy={!!pending.directory} manage={manage} />)}
    </div>
    {nextModel && <LocalChangeConfirmation kind="model" current={spec?.name ?? ui("未选择型号", "No model selected")} next={nextModel.name}
      cancel={() => setChange(undefined)} confirm={() => { setChange(undefined); void selectModel(nextModel.id); }} />}
    {change?.kind === "context" && <LocalChangeConfirmation kind="context" current={`${context / 1024}K`} next={`${change.value / 1024}K`}
      cancel={() => setChange(undefined)} confirm={() => { setChange(undefined); updateContext(change.value); }} />}
  </div>;
}

export function ContinueSession({ title, initial, messages, draft, hasAttachments, close, create }: {
  title: string; initial: string; messages: ChatMessage[]; draft: string; hasAttachments: boolean; close: () => void;
  create: (summary: string, indices: number[], withDraft: boolean) => Promise<void>;
}) {
  const { t: ui } = useLocale();
  const [summary, setSummary] = useState(initial);
  const [withDraft, setWithDraft] = useState(Boolean(draft || hasAttachments));
  const [selected, setSelected] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => { if (dialog.current?.showModal) dialog.current.showModal(); else dialog.current?.setAttribute("open", ""); }, []);
  const submit = async () => {
    if (saving) return;
    setSaving(true);
    try { await create(summary.trim(), selected.slice().sort((a, b) => a - b), withDraft); }
    catch (cause) { setError(String(cause)); setSaving(false); }
  };
  return <dialog className="agent-continue-dialog agent-continue-sheet" ref={dialog} aria-labelledby={heading} onCancel={event => { event.preventDefault(); if (!saving) close(); }}>
    <h2 id={heading}>{ui("在新会话继续", "Continue in a new chat")}</h2>
    <p>{ui("来自 ·", "From ·")} {title}</p>
    <label>{ui("续聊摘要", "Continuation summary")}<textarea className="input" rows={6} maxLength={2700} value={summary} onChange={event => setSummary(event.target.value)} /></label>
    {(draft || hasAttachments) && <label className="agent-continue-check"><input type="checkbox" checked={withDraft} onChange={event => setWithDraft(event.target.checked)} />{ui("带上当前草稿与附件", "Include the current draft and attachments")}</label>}
    {!!messages.length && <details><summary>{ui("选择要带走的原始消息", "Choose messages to carry over")}</summary><div className="agent-continue-messages">
      {messages.map((message, index) => ({ message, index })).filter(({ message }) => !message.img && message.content.trim()).slice(-12).reverse().map(({message, index}) =>
        <label className="agent-continue-check" key={index}><input type="checkbox" checked={selected.includes(index)}
          disabled={selected.length >= 4 && !selected.includes(index)} onChange={event => setSelected(values => event.target.checked ? [...values, index] : values.filter(value => value !== index))} />
          <span title={message.content}>{message.content}</span></label>)}
    </div></details>}
    {error && <p role="alert">{error}</p>}
    <div className="agent-local-buttons"><button className="btn btn-soft" disabled={saving} onClick={close}>{ui("取消", "Cancel")}</button>
      <button className="btn btn-primary" disabled={saving} onClick={() => void submit()}>{ui("创建并继续", "Create and continue")}</button></div>
  </dialog>;
}


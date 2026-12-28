import { useLocale } from "../../lib/locale";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { loadAgentOptions } from "../../lib/agentModels";
import { isCliAgentProvider, providerName } from "../../lib/agentProviders";
import { AppState, todayStr } from "../../lib/types";
import { buildReviewPrompt } from "../../lib/reviewPrompt";
import {
  allowedReviewCategories,
  fetchProviderConfigId,
  useAgentPermissions,
  type RemoteTarget,
} from "../../lib/agentPermissions";
import { Icon } from "../../lib/icons";
import { FEATURE_ICONS } from "../../lib/constants";
import { listReports, saveReport, updateReport, deleteReport, type Report } from "../../lib/db";
import { ConfirmAction } from "../ConfirmAction";
import { Tag, Empty } from "../ui";

export function ReviewView(props: { state: AppState; showToast: (m: string) => void }) {
  const { t: ui } = useLocale();
  const { state, showToast } = props;
  const { permissions } = useAgentPermissions();
  const [configId, setConfigId] = useState<string | undefined>(undefined);
  const [currentOptions, setCurrentOptions] = useState(() => loadAgentOptions());
  const currentProvider = currentOptions.provider ?? "deepseek";
  useEffect(() => {
    let active = true;
    let seq = 0;
    const sync = () => {
      const id = ++seq;
      const opts = loadAgentOptions();
      setCurrentOptions(opts);
      const prov = opts.provider ?? "deepseek";
      void fetchProviderConfigId(prov).then((cid) => { if (active && seq === id) setConfigId(cid); });
    };
    sync();
    window.addEventListener("wb-api-keys-changed", sync);
    window.addEventListener("wb-agent-options-changed", sync);
    window.addEventListener("storage", sync);
    return () => {
      active = false;
      window.removeEventListener("wb-api-keys-changed", sync);
      window.removeEventListener("wb-agent-options-changed", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const reviewTarget: RemoteTarget = {
    provider: currentProvider,
    model: currentOptions.model,
    ...(configId ? { configId } : {}),
  };
  const remoteCats = allowedReviewCategories(permissions, false, reviewTarget);
  const authorizedNames = [
    remoteCats.schedule && ui("日程", "Calendar"),
    remoteCats.todo && ui("待办", "Tasks"),
    remoteCats.finance && ui("财务与预算", "Finances"),
  ].filter(Boolean) as string[];
  const [reports, setReports] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [generating, setGenerating] = useState<Report["type"]>();
  const generatingRef = useRef(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Report>();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [editError, setEditError] = useState("");
  const deleting = useRef(new Set<string>());
  const [deleteIds, setDeleteIds] = useState<string[]>([]);
  const remove = async (id: string) => {
    if (deleting.current.has(id)) return;
    deleting.current.add(id); setDeleteIds([...deleting.current]);
    try {
      await deleteReport(id);
      setReports(current => current.filter(report => report.id !== id));
      setOpenId(current => current === id ? null : current);
    }
    catch (error) { showToast("删除失败：" + String(error)); }
    finally { deleting.current.delete(id); setDeleteIds([...deleting.current]); }
  };

  useEffect(() => {
    let current = true;
    listReports().then(rows => { if (current) setReports(rows); })
      .catch(error => { if (current) setLoadError("读取报告失败：" + String(error)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [loadAttempt]);

  const saveCorrection = async (report: Report) => {
    if (savingRef.current) return;
    const title = report.title.trim(), content = report.content.trim();
    if (!title || !content) { setEditError("请填写标题和正文"); return; }
    savingRef.current = true;
    setSaving(true);
    setEditError("");
    try {
      await updateReport(report.id, { title, content });
      setReports(current => current.map(row => row.id === report.id ? { ...row, title, content } : row));
      setDraft(undefined);
      showToast("更正已保存");
    } catch (error) { setEditError("保存失败：" + String(error)); }
    finally { savingRef.current = false; setSaving(false); }
  };

  const generate = async (type: "week" | "month") => {
    if (generatingRef.current || loading || loadError) return;
    generatingRef.current = true;
    setGenerating(type);
    try {
      const options = loadAgentOptions();
      const provider = options.provider ?? "deepseek";
      if (isCliAgentProvider(provider)) { showToast("复盘仅支持 API 模型，请在助手中选择 API 模型后重试"); return; }
      const liveConfigId = await fetchProviderConfigId(provider);
      const target: RemoteTarget = { provider, model: options.model, ...(liveConfigId ? { configId: liveConfigId } : {}) };
      const cats = allowedReviewCategories(permissions, false, target);
      if (!cats.schedule && !cats.todo && !cats.finance) {
        showToast(ui("日程、待办与财务均未授权发往当前模型，请在「设置 → Agent 助手权限与隐私」开启所需类别后重试", "Remote sharing is off for calendar, tasks, and finances. Enable at least one category in Settings."));
        return;
      }
      const hasKey = await invoke<boolean>("has_api_key", { provider });
      if (!hasKey) { showToast(`请先在用量中心的凭据管理中配置 ${providerName(provider)} API Key`); return; }
      const prompt = buildReviewPrompt(state, type, cats);
      const resp = await invoke<{ content: string; usage_warning?: string }>("chat", {
        messages: [{ role: "system", content: "你是个人工作台助手，请生成简洁中文复盘报告。" }, { role: "user", content: prompt }],
        options,
      });
      const title = `${type === "week" ? "周报" : "月报"} · ${todayStr()}`;
      if (!resp.content?.trim()) throw Error("AI 没有返回报告正文");
      const report = await saveReport({ type, title, content: resp.content, created_at: Date.now() });
      setReports(current => [report, ...current]);
      setOpenId(current => current ?? report.id);
      showToast(resp.usage_warning || "报告已生成并保留");
    } catch (e) {
      showToast("生成失败：" + String(e));
    } finally {
      generatingRef.current = false;
      setGenerating(undefined);
    }
  };

  const ordered = [...reports].sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));

  return (
    <div className="card">
      <div className="card-h">
        <h2><Icon name={FEATURE_ICONS.review} size={20} />{ui("复盘", "Review")}</h2>
        <div className="review-actions">
          <button className="btn btn-sm btn-ghost" disabled={loading || !!loadError || !!generating} onClick={() => generate("week")}>{generating === "week" ? ui("生成中…", "Generating…") : ui("生成周报", "Generate weekly review")}</button>
          <button className="btn btn-sm btn-soft" disabled={loading || !!loadError || !!generating} onClick={() => generate("month")}>{generating === "month" ? ui("生成中…", "Generating…") : ui("生成月报", "Generate monthly review")}</button>
        </div>
      </div>
      <p className="muted" role="status" style={{ margin: "0 0 12px", fontSize: 12 }}>
        {authorizedNames.length
          ? ui(
              `复盘远程发送范围（${providerName(currentProvider)} · ${currentOptions.model}）：仅发送 ${authorizedNames.join("、")}；未开启的类别不会外发。`,
              `Remote review scope (${providerName(currentProvider)} · ${currentOptions.model}): ${authorizedNames.join(", ")} only.`,
            )
          : ui(
              `复盘远程发送范围（${providerName(currentProvider)} · ${currentOptions.model}）：当前未授权任何业务类别，请先在「设置 → Agent 助手权限与隐私」按需开启。`,
              `Remote review scope (${providerName(currentProvider)} · ${currentOptions.model}): no categories authorized.`,
            )}
      </p>
      {loading ? <p role="status">{ui("正在读取复盘报告…", "Loading reviews…")}</p> : loadError ? <p role="alert">{loadError} <button className="btn btn-sm btn-ghost" onClick={() => { setLoading(true); setLoadError(""); setLoadAttempt(previous => previous + 1); }}>{ui("重新读取", "Reload")}</button></p> : reports.length === 0 ? (
        <Empty icon={FEATURE_ICONS.review} image="/whale/empty.png" text={ui("还没有复盘报告，点右上角「生成周报」让鲸鱼娘帮你总结", "Generate a weekly review to see a summary of your work.")} />
      ) : (
        <div className="list">
          {ordered.map(r => (
            <article className="review-report" key={r.id}>
              <div className="item">
                <button type="button" className="item-main review-report-open" aria-expanded={openId === r.id}
                  disabled={!!draft} onClick={() => setOpenId(openId === r.id ? null : r.id)}>
                  <span className="item-title">{r.title}</span>
                  <span className="item-sub">
                    <Tag cls={r.type === "week" ? "tag-income" : "tag-soft"}>{r.type === "week" ? ui("周报", "Weekly review") : ui("月报", "Monthly review")}</Tag>
                    <span>{new Date(r.created_at).toLocaleString("zh-CN")}</span>
                  </span>
                </button>
                <button type="button" className="btn btn-sm btn-ghost" disabled={!!draft || deleteIds.includes(r.id)}
                  aria-label={`更正${r.title}`} onClick={() => { setOpenId(r.id); setDraft(r); setEditError(""); }}>
                  <Icon name="edit" size={16} />{ui("更正", "Edit")}
                </button>
                <ConfirmAction title={ui("删除报告？", "Delete review?")} description={r.title} confirmLabel={ui("确认删除", "Confirm deletion")} label={`删除${r.title}`}
                  className="icon-btn danger" disabled={!!draft || deleteIds.includes(r.id)} onConfirm={() => void remove(r.id)}>
                  <Icon name="trash" size={18} />
                </ConfirmAction>
              </div>
              {draft?.id === r.id ? (
                <form className="report-body review-editor" onSubmit={e => { e.preventDefault(); void saveCorrection(draft); }}>
                  <label>{ui("报告标题", "Review title")}<input autoFocus className="input" value={draft.title} disabled={saving}
                    onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
                  <label>{ui("报告正文", "Review text")}<textarea className="textarea" value={draft.content} disabled={saving}
                    onChange={e => setDraft({ ...draft, content: e.target.value })} /></label>
                  {editError && <p role="alert">{editError}</p>}
                  <div className="review-actions">
                    <button type="button" className="btn btn-sm btn-ghost" disabled={saving} onClick={() => setDraft(undefined)}>{ui("取消", "Cancel")}</button>
                    <button type="submit" className="btn btn-sm btn-primary" disabled={saving}>{saving ? ui("保存中…", "Saving…") : ui("保存更正", "Save changes")}</button>
                  </div>
                </form>
              ) : openId === r.id && <div className="report-body"><div className="report-content">{r.content}</div></div>}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

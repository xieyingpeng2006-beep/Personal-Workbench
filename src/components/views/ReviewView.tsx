import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { loadAgentOptions } from "../../lib/agentModels";
import { AppState, todayStr, addDays, money } from "../../lib/types";
import { Icon } from "../../lib/icons";
import { FEATURE_ICONS } from "../../lib/constants";
import { listReports, saveReport, updateReport, deleteReport, type Report } from "../../lib/db";
import { ConfirmAction } from "../ConfirmAction";
import { Tag, Empty } from "../ui";

function buildPrompt(state: AppState, type: "week" | "month"): string {
  const today = todayStr();
  const start = type === "week" ? addDays(today, -6) : today.slice(0, 8) + "01";
  const evs = state.schedule.filter((e) => e.日期 >= start && e.日期 <= today);
  const done = state.todo.filter((x) => x.状态 === "已完成");
  const mt = state.txn.filter((x) => x.日期 >= start && x.日期 <= today);
  const inc = mt.filter((x) => x.类型 === "收入").reduce((a, x) => a + (+x.金额 || 0), 0);
  const exp = mt.filter((x) => x.类型 === "支出").reduce((a, x) => a + (+x.金额 || 0), 0);
  const label = type === "week" ? "本周" : "本月";
  return `请生成${label}（${start} 至 ${today}）复盘报告，包括：1. 日程情况（共 ${evs.length} 条${evs.length ? "：" + evs.map((e) => e.标题).join("、") : ""}）；2. 待办完成情况（已完成 ${done.length} 条）；3. 收支概况（收入 ${money(inc)}，支出 ${money(exp)}，预算 ${money(+state.settings.budget || 0)}）；4. 给出下一步建议。用简洁中文分点输出。`;
}

export function ReviewView(props: { state: AppState; showToast: (m: string) => void }) {
  const { state, showToast } = props;
  const [reports, setReports] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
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
      .catch(error => { if (current) showToast("读取报告失败：" + String(error)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, []);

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
    if (generatingRef.current || loading) return;
    generatingRef.current = true;
    setGenerating(type);
    try {
      const hasKey = await invoke<boolean>("has_api_key");
      if (!hasKey) { showToast("请先在用量中心的凭据管理中配置 DeepSeek API Key"); return; }
      const prompt = buildPrompt(state, type);
      const resp = await invoke<{ content: string; usage_warning?: string }>("chat", {
        messages: [{ role: "system", content: "你是个人工作台助手，请生成简洁中文复盘报告。" }, { role: "user", content: prompt }],
        options: loadAgentOptions(),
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
        <h2><Icon name={FEATURE_ICONS.review} size={20} />复盘</h2>
        <div className="review-actions">
          <button className="btn btn-sm btn-ghost" disabled={loading || !!generating} onClick={() => generate("week")}>{generating === "week" ? "生成中…" : "生成周报"}</button>
          <button className="btn btn-sm btn-soft" disabled={loading || !!generating} onClick={() => generate("month")}>{generating === "month" ? "生成中…" : "生成月报"}</button>
        </div>
      </div>
      {loading ? <p role="status">正在读取复盘报告…</p> : reports.length === 0 ? (
        <Empty icon={FEATURE_ICONS.review} image="/whale/empty.png" text="还没有复盘报告，点右上角「生成周报」让鲸鱼娘帮你总结" />
      ) : (
        <div className="list">
          {ordered.map(r => (
            <article className="review-report" key={r.id}>
              <div className="item">
                <button type="button" className="item-main review-report-open" aria-expanded={openId === r.id}
                  disabled={!!draft} onClick={() => setOpenId(openId === r.id ? null : r.id)}>
                  <span className="item-title">{r.title}</span>
                  <span className="item-sub">
                    <Tag cls={r.type === "week" ? "tag-income" : "tag-soft"}>{r.type === "week" ? "周报" : "月报"}</Tag>
                    <span>{new Date(r.created_at).toLocaleString("zh-CN")}</span>
                  </span>
                </button>
                <button type="button" className="btn btn-sm btn-ghost" disabled={!!draft || deleteIds.includes(r.id)}
                  aria-label={`更正${r.title}`} onClick={() => { setOpenId(r.id); setDraft(r); setEditError(""); }}>
                  <Icon name="edit" size={16} />更正
                </button>
                <ConfirmAction title="删除报告？" description={r.title} confirmLabel="确认删除" label={`删除${r.title}`}
                  className="icon-btn danger" disabled={!!draft || deleteIds.includes(r.id)} onConfirm={() => void remove(r.id)}>
                  <Icon name="trash" size={18} />
                </ConfirmAction>
              </div>
              {draft?.id === r.id ? (
                <form className="report-body review-editor" onSubmit={e => { e.preventDefault(); void saveCorrection(draft); }}>
                  <label>报告标题<input autoFocus className="input" value={draft.title} disabled={saving}
                    onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
                  <label>报告正文<textarea className="textarea" value={draft.content} disabled={saving}
                    onChange={e => setDraft({ ...draft, content: e.target.value })} /></label>
                  {editError && <p role="alert">{editError}</p>}
                  <div className="review-actions">
                    <button type="button" className="btn btn-sm btn-ghost" disabled={saving} onClick={() => setDraft(undefined)}>取消</button>
                    <button type="submit" className="btn btn-sm btn-primary" disabled={saving}>{saving ? "保存中…" : "保存更正"}</button>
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

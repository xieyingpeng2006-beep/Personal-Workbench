import { useMemo, useState } from "react";
import { useLocale } from "../lib/locale";
import {
  archiveBriefReport,
  BRIEF_PERIOD_LABELS,
  BRIEF_SOURCE_LABELS,
  briefLabel,
  deleteBriefReport,
  filterBriefReports,
  generateBriefSnapshot,
  resolveBriefSchedule,
  resolveBriefTodo,
  useBriefings,
  type BriefDateRange,
  type BriefPeriod,
  type BriefPreferences,
  type BriefReport,
} from "../lib/briefings";
import { syncBriefJobs, useApprovals, useCenter } from "../lib/taskCenter";
import { todayStr, type AppState } from "../lib/types";
import type { OpenModal } from "../lib/constants";
import { Icon } from "../lib/icons";

export function BriefingPanel({
  state,
  openModal,
  onAskBrief,
  showToast,
}: {
  state: AppState;
  openModal: OpenModal;
  onAskBrief?: (report: BriefReport) => void;
  showToast?: (msg: string) => void;
}) {
  const { t: ui } = useLocale();
  const today = todayStr();
  const { reports, prefs, setPrefs } = useBriefings();
  const approvals = useApprovals();
  const taskCenter = useCenter();
  const [period, setPeriod] = useState<BriefPeriod>(() => (new Date().getHours() >= 18 ? "evening" : "morning"));
  const [showHistory, setShowHistory] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [histPeriod, setHistPeriod] = useState<"all" | BriefPeriod>("all");
  const [histRange, setHistRange] = useState<BriefDateRange>("all");
  const [customDay, setCustomDay] = useState(today);
  const [draftPrefs, setDraftPrefs] = useState<BriefPreferences>(prefs);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const pendingApprovalList = useMemo(
    () => Array.from(approvals, ([id, item]) => ({ id, title: item.title })),
    [approvals],
  );

  const liveDraft = useMemo(
    () => generateBriefSnapshot(state, today, period, prefs, pendingApprovalList, taskCenter.tasks),
    [state, today, period, prefs, pendingApprovalList, taskCenter.tasks],
  );

  const selectedReport = useMemo(
    () => (selectedId ? reports.find((r) => r.id === selectedId) ?? null : null),
    [selectedId, reports],
  );

  const latestTodayReport = useMemo(
    () => reports.find((r) => r.day === today && r.period === period) ?? null,
    [reports, today, period],
  );

  const activeReport: BriefReport | null = selectedReport ?? latestTodayReport;
  const displayContent = selectedReport ? selectedReport.content : liveDraft.content;
  const displayRelated = selectedReport ? selectedReport.related : liveDraft.related;

  const filteredHistory = useMemo(
    () => filterBriefReports(reports, histPeriod, histRange, customDay, today),
    [reports, histPeriod, histRange, customDay, today],
  );

  const handleGenerate = async () => {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const { report, deduplicated } = await archiveBriefReport(liveDraft, "manual");
      setSelectedId(report.id);
      const msg = deduplicated
        ? ui(`今日${BRIEF_PERIOD_LABELS[period]}内容无变化，沿用已归档记录`, "No changes since the last archived briefing today.")
        : ui(`已生成并归档 ${briefLabel(report)}`, `Archived ${briefLabel(report)}`);
      setNotice(msg);
      showToast?.(msg);
    } catch (err) {
      setNotice(ui("简报归档失败：", "Could not archive briefing: ") + String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAsk = async () => {
    if (!onAskBrief || busy) return;
    if (selectedReport) {
      onAskBrief(selectedReport);
      return;
    }
    setBusy(true);
    try {
      const { report } = await archiveBriefReport(liveDraft, "manual");
      setSelectedId(report.id);
      onAskBrief(report);
    } catch {
      onAskBrief({
        id: "live-" + today + "-" + period,
        day: liveDraft.day,
        period: liveDraft.period,
        title: liveDraft.title,
        content: liveDraft.content,
        source: "manual",
        related: liveDraft.related,
        contentHash: liveDraft.contentHash,
        createdAt: Date.now(),
      });
    } finally {
      setBusy(false);
    }
  };

  const saveSettings = async () => {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const saved = await setPrefs(draftPrefs);
      try {
        await syncBriefJobs(saved);
      } catch (syncErr) {
        const warn = ui("简报偏好已保存，但定时任务同步失败，请重试：", "Preferences saved, but syncing scheduled jobs failed: ") + String(syncErr);
        setNotice(warn);
        showToast?.(warn);
        return;
      }
      setShowSettings(false);
      const msg = ui("简报偏好已保存，将应用于后续生成与定时归档", "Briefing preferences saved for future briefings.");
      setNotice(msg);
      showToast?.(msg);
    } catch (err) {
      setNotice(ui("保存失败：", "Save failed: ") + String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card brief-card" aria-label={ui("早晚简报", "Daily briefings")}>
      <div className="card-h">
        <h2>
          <Icon name="review" size={20} />
          {selectedReport ? briefLabel(selectedReport) : ui(`今日${BRIEF_PERIOD_LABELS[period]}`, period === "morning" ? "Morning Briefing" : "Evening Briefing")}
        </h2>
        <div className="brief-head-actions">
          <div className="seg" role="group" aria-label={ui("简报时段", "Briefing period")}>
            <button
              type="button"
              className={period === "morning" && !selectedReport ? "on" : ""}
              onClick={() => { setSelectedId(null); setPeriod("morning"); setNotice(""); }}
            >
              {ui("早间简报", "Morning")}
            </button>
            <button
              type="button"
              className={period === "evening" && !selectedReport ? "on" : ""}
              onClick={() => { setSelectedId(null); setPeriod("evening"); setNotice(""); }}
            >
              {ui("晚间简报", "Evening")}
            </button>
          </div>
          <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void handleGenerate()}>
            {ui("手动生成并归档", "Archive now")}
          </button>
          {onAskBrief && (
            <button type="button" className="btn btn-sm btn-soft" disabled={busy} onClick={() => void handleAsk()}>
              {ui("在助手中追问", "Ask assistant")}
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-expanded={showHistory}
            onClick={() => { setShowHistory((v) => !v); setShowSettings(false); }}
          >
            {ui(`历史 (${reports.length})`, `History (${reports.length})`)}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-expanded={showSettings}
            onClick={() => { setDraftPrefs(prefs); setShowSettings((v) => !v); setShowHistory(false); }}
          >
            {ui("简报设置", "Settings")}
          </button>
        </div>
      </div>

      {selectedReport && (
        <div className="brief-snapshot-banner" role="status">
          <span>
            {ui("正在查看历史快照 · ", "Viewing archived snapshot · ")}
            {BRIEF_SOURCE_LABELS[selectedReport.source]} · {new Date(selectedReport.createdAt).toLocaleString("zh-CN")}
          </span>
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSelectedId(null)}>
              {ui("回到今日实时简报", "Back to today")}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={busy}
              onClick={() => void deleteBriefReport(selectedReport.id).then(() => { setSelectedId(null); showToast?.("已删除简报"); })}
            >
              {ui("删除", "Delete")}
            </button>
          </div>
        </div>
      )}

      {showSettings && (
        <div className="brief-settings-panel" aria-label={ui("简报时间与来源设置", "Briefing preferences")}>
          <div className="brief-settings-grid">
            <label>
              <span>
                <input
                  type="checkbox"
                  checked={draftPrefs.autoMorning}
                  onChange={(e) => setDraftPrefs((p) => ({ ...p, autoMorning: e.target.checked }))}
                />{" "}
                {ui("每日自动早间简报", "Auto morning briefing")}
              </span>
              <input
                type="time"
                className="input"
                aria-label={ui("早间简报时间", "Morning briefing time")}
                value={draftPrefs.morningTime}
                onChange={(e) => setDraftPrefs((p) => ({ ...p, morningTime: e.target.value }))}
              />
            </label>
            <label>
              <span>
                <input
                  type="checkbox"
                  checked={draftPrefs.autoEvening}
                  onChange={(e) => setDraftPrefs((p) => ({ ...p, autoEvening: e.target.checked }))}
                />{" "}
                {ui("每日自动晚间简报", "Auto evening briefing")}
              </span>
              <input
                type="time"
                className="input"
                aria-label={ui("晚间简报时间", "Evening briefing time")}
                value={draftPrefs.eveningTime}
                onChange={(e) => setDraftPrefs((p) => ({ ...p, eveningTime: e.target.value }))}
              />
            </label>
          </div>
          <div className="brief-sources-row" role="group" aria-label={ui("简报纳入来源", "Briefing sources")}>
            <label><input type="checkbox" checked={draftPrefs.includeSchedule} onChange={(e) => setDraftPrefs((p) => ({ ...p, includeSchedule: e.target.checked }))} /> {ui("日程", "Calendar")}</label>
            <label><input type="checkbox" checked={draftPrefs.includeTodo} onChange={(e) => setDraftPrefs((p) => ({ ...p, includeTodo: e.target.checked }))} /> {ui("待办", "Tasks")}</label>
            <label><input type="checkbox" checked={draftPrefs.includeFinance} onChange={(e) => setDraftPrefs((p) => ({ ...p, includeFinance: e.target.checked }))} /> {ui("收支与预算", "Finances")}</label>
            <label><input type="checkbox" checked={draftPrefs.includeApprovals} onChange={(e) => setDraftPrefs((p) => ({ ...p, includeApprovals: e.target.checked }))} /> {ui("待确认操作", "Pending approvals")}</label>
          </div>
          <p className="muted" style={{ margin: "4px 0 8px", fontSize: 12 }}>
            {ui("默认纯本机生成；停用来源仅影响后续新生成的简报，不修改已保存的历史快照。", "Generated locally by default. Disabling a source only affects future briefings.")}
          </p>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void saveSettings()}>
              {ui("保存偏好", "Save preferences")}
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowSettings(false)}>
              {ui("取消", "Cancel")}
            </button>
          </div>
        </div>
      )}

      {showHistory && (
        <div className="brief-history-panel" aria-label={ui("历史简报列表", "Briefing history")}>
          <div className="brief-history-filters">
            <select aria-label={ui("筛选简报时段", "Filter period")} className="select" value={histPeriod} onChange={(e) => setHistPeriod(e.target.value as "all" | BriefPeriod)}>
              <option value="all">{ui("全部时段", "All periods")}</option>
              <option value="morning">{ui("早间简报", "Morning")}</option>
              <option value="evening">{ui("晚间简报", "Evening")}</option>
            </select>
            <select aria-label={ui("筛选简报日期范围", "Filter date range")} className="select" value={histRange} onChange={(e) => setHistRange(e.target.value as BriefDateRange)}>
              <option value="all">{ui("全部日期", "All dates")}</option>
              <option value="today">{ui("今天", "Today")}</option>
              <option value="last7">{ui("近 7 天", "Last 7 days")}</option>
              <option value="month">{ui("本月", "This month")}</option>
              <option value="custom">{ui("指定日期", "Custom date")}</option>
            </select>
            {histRange === "custom" && (
              <input type="date" aria-label={ui("指定简报日期", "Custom briefing date")} className="input" value={customDay} onChange={(e) => setCustomDay(e.target.value)} />
            )}
          </div>
          {!filteredHistory.length ? (
            <p className="muted" style={{ margin: "8px 0" }}>{ui("当前筛选下暂无已归档简报。", "No archived briefings match the filter.")}</p>
          ) : (
            <div className="brief-history-list">
              {filteredHistory.map((item) => (
                <div className={"brief-history-row" + (activeReport?.id === item.id ? " active" : "")} key={item.id}>
                  <button type="button" className="brief-history-open" onClick={() => { setSelectedId(item.id); setPeriod(item.period); }}>
                    <strong>{briefLabel(item)}</strong>
                    <small>{BRIEF_SOURCE_LABELS[item.source]} · {new Date(item.createdAt).toLocaleString("zh-CN")}</small>
                  </button>
                  {onAskBrief && (
                    <button type="button" className="btn btn-sm btn-soft" onClick={() => onAskBrief(item)}>
                      {ui("追问", "Ask")}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <pre className="brief-content">{displayContent}</pre>

      {(displayRelated.schedules.length > 0 || displayRelated.todos.length > 0) && (
        <div className="brief-related" aria-label={ui("简报关联原事项", "Linked items")}>
          <div className="brief-related-title">{ui("关联原事项（按原始 ID 精确跳转）", "Linked source items (by exact ID)")}</div>
          <div className="brief-related-chips">
            {displayRelated.schedules.map((ref) => {
              const live = resolveBriefSchedule(state, ref);
              return live ? (
                <button
                  type="button"
                  key={`s-${ref.id}`}
                  className="btn btn-sm btn-soft"
                  onClick={() => openModal("schedule", live.id)}
                >
                  <Icon name="cal" size={14} /> {live.标题}（{ref.time}）
                </button>
              ) : (
                <span key={`s-${ref.id}`} className="tag tag-soft brief-deleted-item" title={ui("该原日程已删除，不会跳转到同名其他日程", "Original event deleted")}>
                  {ref.title} · {ui("原事项已删除", "Deleted")}
                </span>
              );
            })}
            {displayRelated.todos.map((ref) => {
              const live = resolveBriefTodo(state, ref);
              return live ? (
                <button
                  type="button"
                  key={`t-${ref.id}`}
                  className="btn btn-sm btn-soft"
                  onClick={() => openModal("todo", live.id)}
                >
                  <Icon name="check" size={14} /> {live.标题}
                </button>
              ) : (
                <span key={`t-${ref.id}`} className="tag tag-soft brief-deleted-item" title={ui("该原待办已删除，不会跳转到同名其他待办", "Original task deleted")}>
                  {ref.title} · {ui("原事项已删除", "Deleted")}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {notice && <p role="status" className="muted" style={{ margin: "8px 0 0", fontSize: 12 }}>{notice}</p>}
    </div>
  );
}

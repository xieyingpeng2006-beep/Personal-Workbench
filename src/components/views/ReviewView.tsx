import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { loadAgentOptions } from "../../lib/agentModels";
import { AppState, todayStr, addDays, money } from "../../lib/types";
import { Icon } from "../../lib/icons";
import { listReports, saveReport, deleteReport, Report } from "../../lib/db";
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
  const [generating, setGenerating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const deleting = useRef(new Set<string>());
  const removedIds = useRef(new Set<string>());
  const loadEpoch = useRef(0);
  const [deleteIds, setDeleteIds] = useState<string[]>([]);
  const remove = async (id: string) => {
    if (deleting.current.has(id)) return;
    deleting.current.add(id); setDeleteIds([...deleting.current]);
    try { await deleteReport(id); removedIds.current.add(id); setReports(current => current.filter(report => report.id !== id)); }
    catch (error) { showToast("删除失败：" + String(error)); }
    finally { deleting.current.delete(id); setDeleteIds([...deleting.current]); }
  };

  const load = async () => {
    const epoch = ++loadEpoch.current;
    try { const rows = await listReports(); if (epoch === loadEpoch.current) setReports(rows.filter(report => !removedIds.current.has(report.id))); }
    catch (error) { if (epoch === loadEpoch.current) showToast("读取报告失败：" + String(error)); }
  };
  useEffect(() => { load(); }, []);

  const generate = async (type: "week" | "month") => {
    if (generating) return;
    setGenerating(true);
    try {
      const hasKey = await invoke<boolean>("has_api_key");
      if (!hasKey) { showToast("请先在设置里配置 DeepSeek Key"); return; }
      const prompt = buildPrompt(state, type);
      const resp = await invoke<{ content: string; usage_warning?: string }>("chat", {
        messages: [{ role: "system", content: "你是个人工作台助手，请生成简洁中文复盘报告。" }, { role: "user", content: prompt }],
        options: loadAgentOptions(),
      });
      const title = `${type === "week" ? "周报" : "月报"} · ${todayStr()}`;
      await saveReport({ type, title, content: resp.content || "（空）", created_at: Date.now() });
      showToast(resp.usage_warning || "复盘报告已生成");
      load();
    } catch (e) {
      showToast("生成失败：" + String(e));
    } finally {
      setGenerating(false);
    }
  };

  const open = reports.find((r) => r.id === openId);

  return (
    <div className="card">
      <div className="card-h">
        <h2><Icon name="chart" size={20} />复盘</h2>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn btn-sm btn-ghost" disabled={generating} onClick={() => generate("week")}>{generating ? "生成中…" : "生成周报"}</button>
          <button className="btn btn-sm btn-soft" disabled={generating} onClick={() => generate("month")}>生成月报</button>
        </div>
      </div>
      {reports.length === 0 ? (
        <Empty icon="chart" image="/whale/empty.png" text="还没有复盘报告，点右上角「生成周报」让鲸鱼娘帮你总结" />
      ) : (
        <div className="list">
          {reports.map((r) => (
            <div className="item" key={r.id}>
              <div className="item-main" style={{ cursor: "pointer" }} onClick={() => setOpenId(openId === r.id ? null : r.id)}>
                <div className="item-title">{r.title}</div>
                <div className="item-sub">
                  <Tag cls={r.type === "week" ? "tag-income" : "tag-soft"}>{r.type === "week" ? "周报" : "月报"}</Tag>
                  <span>{new Date(r.created_at).toLocaleString("zh-CN")}</span>
                </div>
              </div>
              <button className="icon-btn danger" aria-label={`删除${r.title}`} disabled={deleteIds.includes(r.id)} onClick={() => void remove(r.id)}><Icon name="trash" size={18} /></button>
            </div>
          ))}
        </div>
      )}
      {open && (
        <div className="report-body">
          <div className="report-content">{open.content}</div>
        </div>
      )}
    </div>
  );
}

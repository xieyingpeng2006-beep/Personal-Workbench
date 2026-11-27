import { BackgroundSettings } from "../Backgrounds";
import { ConfirmAction } from "../ConfirmAction";
import { setFollowUpMode, useFollowUpMode } from "../../lib/agentTurn";
import { LocalModelSettings } from "../LocalAgentControls";
import { LocalGpuSettings } from "../LocalGpuSettings";
import { setUiLocale, useLocale, type UiLocale } from "../../lib/locale";
import { useRef, useState } from "react";
import { AppState, RecordInput, todayStr } from "../../lib/types";
import { Icon } from "../../lib/icons";
import { APP_NAME } from "../../lib/constants";
import { exportCsv, exportIcal, exportMarkdown, exportJsonLd } from "../../lib/export";
import { importCsvBill, importIcs, importJsonLd } from "../../lib/import";
import { LockSettings } from "../LockScreen";
import { clearAndReload } from "../../lib/dataActions";
import { decodeBackup, encodeBackup } from "../../lib/backup";
import { previewLegacyRepair } from "../../lib/legacyRepair";
import { MusicRhythmOptions } from "../music/MusicRhythmOptions";
import type { MusicRhythmMode } from "../../hooks/useRhythmMode";

type ImportedRecord = { kind: "schedule" | "todo" | "txn"; input: RecordInput };
type ImportRecords = (records: ImportedRecord[]) => Promise<void>;

async function handleImport(file: File, format: "csv" | "ics" | "jsonld", importRecords: ImportRecords, showToast: (m: string) => void, ui: ReturnType<typeof useLocale>["t"]) {
  try {
    const text = await file.text();
    const records: ImportedRecord[] = [];
    const collect = (kind: ImportedRecord["kind"], input: RecordInput) => {
      records.push({ kind, input });
      return "";
    };
    let warning = "";
    if (format === "csv") importCsvBill(text, collect, (_count, error) => { warning = error || ""; });
    else if (format === "ics") importIcs(text, collect, () => {});
    else importJsonLd(text, collect, () => {});
    if (!records.length) { showToast(warning || ui("未找到可导入的记录，请检查文件格式", "No records found. Check the file format.")); return; }
    await importRecords(records);
    showToast(ui(`已导入 ${records.length} 条记录${warning}`, `Imported ${records.length} records${warning}`));
  } catch (error) {
    showToast(ui("导入失败，原数据已保留：", "Import failed. Original data was kept: ") + String(error));
  }
}

export function SettingsView(props: { keepPlayerDock: boolean; onChangePlayerDock: (keep: boolean) => void; rhythmMode: MusicRhythmMode; onChangeRhythmMode: (mode: MusicRhythmMode) => void; state: AppState; setBudget: (v: number) => void; toggleReduce: () => void; showToast: (m: string) => void; importRecords: ImportRecords; clearData: () => Promise<void>; restoreBackup: (state: AppState) => Promise<void>; repairLegacyData: (expected: AppState) => Promise<void>; darkMode: boolean; setDarkMode: (v: boolean) => void }) {
  const { locale, t: ui } = useLocale();
  const { state, setBudget, toggleReduce, showToast, importRecords, clearData, darkMode, setDarkMode, keepPlayerDock, onChangePlayerDock } = props;
  const followUpMode = useFollowUpMode();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [repair, setRepair] = useState<(ReturnType<typeof previewLegacyRepair> & { original: AppState }) | null>(null);
  const applyRepair = async () => {
    if (!repair || busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try { await props.repairLegacyData(repair.original); setRepair(null); }
    catch (error) { showToast("修复失败，原数据已保留：" + String(error)); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const importFile = async (file: File, format: "csv" | "ics" | "jsonld") => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try { await handleImport(file, format, importRecords, showToast, ui); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const clear = async () => {
    if (busyRef.current || !confirm(ui("确定清空全部数据？此操作不可恢复。", "Permanently clear all data? This cannot be undone."))) return;
    busyRef.current = true; setBusy(true);
    try {
      await clearAndReload(clearData);
    } catch (error) {
      showToast(ui("清空失败：", "Could not clear data: ") + String(error));
    } finally { busyRef.current = false; setBusy(false); }
  };
  const exportJson = () => {
    const blob = new Blob([encodeBackup(state)], { type: "application/json" });
    if (blob.size > 32 * 1024 * 1024) { showToast(ui("备份超过 32 MiB，请减少附件后重试", "Backup exceeds 32 MiB. Reduce attachments and retry.")); return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "个人工作台备份-" + todayStr() + ".json";
    a.click();
    URL.revokeObjectURL(a.href);
    showToast(ui("已导出备份", "Backup exported"));
  };
  const restore = async (file: File) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try {
      if (file.size > 32 * 1024 * 1024) throw Error("备份超过 32 MiB，请拆分附件后重试");
      const parsed = decodeBackup(await file.text(), state);
      const next = parsed.state;
      const summary = `日程 ${next.schedule.length} 条、待办 ${next.todo.length} 条、流水 ${next.txn.length} 条、账户 ${next.accounts.length} 个`;
      if (!confirm(`恢复“${file.name}”？\n${summary}\n${parsed.warning}\n将覆盖这些业务数据、预算、减少透明设置与任务文件路径。音乐和登录凭证不受影响。`)) return;
      await props.restoreBackup(next);
    } catch (error) { showToast("恢复失败，原数据已保留：" + String(error)); }
    finally { busyRef.current = false; setBusy(false); }
  };
  return (
    <>
      <div className="card">
        <div className="card-h"><h2><Icon name="globe" size={20} />{ui("语言", "Language")}</h2></div>
        <div className="settings-list">
          <label className="setting-row"><span className="t">{ui("界面语言", "Interface language")}</span>
            <select className="input settings-language" value={locale} onChange={event => {
              try { setUiLocale(event.target.value as UiLocale); }
              catch { showToast(ui("语言设置保存失败", "Could not save the language setting.")); }
            }}>
              <option value="zh-CN" lang="zh-CN">简体中文</option>
              <option value="en" lang="en">English</option>
            </select>
          </label>
        </div>
      </div>
      <BackgroundSettings>
        <div className="setting-row player-dock-setting">
          <div><div className="t">{ui("主界面播放岛 ·", "Player dock ·")} {keepPlayerDock ? ui("已保留", "Shown") : ui("已隐藏", "Hidden")}</div>
            <div className="d">{ui("收起播放器后保留底部播放控件。Agent 页面始终隐藏播放岛。", "Keep the playback controls visible when the player is closed. The dock is hidden on the Agent page.")}</div></div>
          <ConfirmAction className="btn btn-soft btn-sm"
            title={keepPlayerDock ? ui("取消保留播放岛？", "Hide the player dock?") : ui("在主界面保留播放岛？", "Show the player dock?")}
            description={keepPlayerDock ? ui("底部播放岛将隐藏，音乐继续播放。仍可从侧栏打开播放器。", "Music keeps playing. You can still open the player from the sidebar.") : ui("收起播放器后，底部播放岛将重新显示。", "The playback controls will remain visible when the player is closed.")}
            confirmLabel={keepPlayerDock ? ui("确认隐藏", "Hide dock") : ui("确认保留", "Show dock")}
            onConfirm={() => onChangePlayerDock(!keepPlayerDock)}>{keepPlayerDock ? ui("取消保留", "Hide") : ui("保留", "Show")}</ConfirmAction>
        </div>
        <MusicRhythmOptions mode={props.rhythmMode} onChange={props.onChangeRhythmMode} />
      </BackgroundSettings>
      <div className="card" id="local-model-settings">
        <div className="card-h"><h2 tabIndex={-1}><Icon name="gear" size={20} />{ui("本地模型", "Local models")}</h2></div>
        <div className="settings-list"><div className="agent-local-settings"><LocalModelSettings showToast={showToast} /><LocalGpuSettings /></div></div>
      </div>
      <div className="card">
        <div className="card-h"><h2><Icon name="gear" size={20} />{ui("数据与备份", "Data and backups")}</h2></div>
        <div className="settings-list">
          <div className="setting-row">
            <div><div className="t">{ui("业务 JSON 备份", "Workspace JSON backup")}</div><div className="d">{ui("日程、待办及附件、流水、账户与工作台设置；不含音乐、登录凭证、纪念日、应用列表和复盘报告", "Includes events, tasks and attachments, transactions, accounts, and workspace settings. Excludes music, credentials, anniversaries, app lists, and reviews.")}</div></div>
            <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={exportJson}><Icon name="download" size={16} />{ui("导出", "Export")}</button>
              <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => document.getElementById("backupImportFile")?.click()}>{ui("恢复备份", "Restore backup")}</button>
            </div>
            <input id="backupImportFile" type="file" accept=".json" style={{ display: "none" }} onChange={event => { const file = event.target.files?.[0]; if (file) void restore(file); event.target.value = ""; }} />
          </div>
          <div className="setting-row">
            <div><div className="t">{ui("导出 CSV（记账流水）", "Export transactions as CSV")}</div><div className="d">{ui("Excel / 表格软件可直接打开", "Open in Excel or other spreadsheet apps.")}</div></div>
            <button className="btn btn-soft btn-sm" onClick={() => { exportCsv(state.txn, "记账流水-" + todayStr() + ".csv"); showToast("已导出 CSV"); }}>{ui("导出", "Export")}</button>
          </div>
          <div className="setting-row">
            <div><div className="t">{ui("检查旧导入数据", "Check legacy imports")}</div><div className="d">{ui("预览日期格式和已导入流水的正负号修复；不能判断的内容保留供核对", "Preview date and transaction sign corrections. Ambiguous entries are kept for review.")}</div></div>
            <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => setRepair({ ...previewLegacyRepair(state), original: state })}>{ui("检查", "Check")}</button>
          </div>
          {repair && <div className="setting-row" style={{ display: "block" }}>
            <p role="status">{ui("可修复", "Corrections:")} {repair.changes.length} {ui("处，需核对", " · Review:")} {repair.issues.length} {ui("处。建议先导出业务备份。", ". Export a backup first.")}</p>
            <div style={{ maxHeight: 240, overflowY: "auto" }}>
              {repair.changes.map((text, i) => <div key={`fix-${i}`}>{text}</div>)}
              {repair.issues.map((text, i) => <div key={`issue-${i}`}>{text}</div>)}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <button className="btn btn-primary btn-sm" disabled={busy || !repair.changes.length} onClick={() => void applyRepair()}>{ui("应用以上修复", "Apply corrections")}</button>
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setRepair(null)}>{ui("关闭预览", "Close preview")}</button>
            </div>
          </div>}
          <div className="setting-row">
            <div><div className="t">{ui("导出 iCal（日程）", "Export calendar as iCal")}</div><div className="d">{ui("可导入系统日历 / 手机日历", "Import into a desktop or phone calendar.")}</div></div>
            <button className="btn btn-soft btn-sm" onClick={() => { exportIcal(state.schedule, "日程-" + todayStr() + ".ics"); showToast("已导出 iCal"); }}>{ui("导出", "Export")}</button>
          </div>
          <div className="setting-row">
            <div><div className="t">{ui("导出 Markdown / JSON-LD", "Export Markdown / JSON-LD")}</div><div className="d">{ui("Markdown 汇总、Schema.org 结构化数据", "Markdown summary or Schema.org structured data.")}</div></div>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn btn-soft btn-sm" onClick={() => { exportMarkdown(state, "数据汇总-" + todayStr() + ".md"); showToast("已导出 Markdown"); }}>MD</button>
              <button className="btn btn-soft btn-sm" onClick={() => { exportJsonLd(state, "数据-" + todayStr() + ".jsonld"); showToast("已导出 JSON-LD"); }}>JSON-LD</button>
            </div>
          </div>
          <div className="setting-row">
            <div><div className="t">{ui("导入 CSV 账单", "Import CSV statements")}</div><div className="d">{ui("解析支付宝 / 微信 / 银行导出的账单 CSV，追加为流水", "Add transactions from Alipay, WeChat, or bank CSV statements.")}</div></div>
            <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => document.getElementById("csvImportFile")?.click()}><Icon name="upload" size={16} />{ui("导入", "Import")}</button>
            <input id="csvImportFile" type="file" accept=".csv,.txt" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f, "csv"); e.target.value = ""; }} />
          </div>
          <div className="setting-row">
            <div><div className="t">{ui("导入 iCal 日程", "Import iCal events")}</div><div className="d">{ui("导入 .ics 文件（系统日历 / 手机日历导出）", "Import .ics files from a desktop or phone calendar.")}</div></div>
            <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => document.getElementById("icsImportFile")?.click()}><Icon name="upload" size={16} />{ui("导入", "Import")}</button>
            <input id="icsImportFile" type="file" accept=".ics" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f, "ics"); e.target.value = ""; }} />
          </div>
          <div className="setting-row">
            <div><div className="t">{ui("导入 JSON-LD", "Import JSON-LD")}</div><div className="d">{ui("导入本应用导出的 schema.org 结构化数据", "Import Schema.org data exported by Hourchord.")}</div></div>
            <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => document.getElementById("jsonldImportFile")?.click()}><Icon name="upload" size={16} />{ui("导入", "Import")}</button>
            <input id="jsonldImportFile" type="file" accept=".jsonld,.json" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f, "jsonld"); e.target.value = ""; }} />
          </div>
          <div className="setting-row">
            <div><div className="t">{ui("清空全部数据", "Clear all data")}</div><div className="d">{ui("删除日程、待办、资金所有记录（不可恢复）", "Permanently delete all calendar, task, and finance records.")}</div></div>
            <button className="btn btn-danger btn-sm" disabled={busy} onClick={clear}>{busy ? ui("处理中…", "Working…") : ui("清空", "Clear")}</button>
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-h"><h2><Icon name="gear" size={20} />{ui("偏好设置", "Preferences")}</h2></div>
        <div className="settings-list">
          <div className="setting-row">
            <div><div className="t">{ui("Agent 运行中发送", "Agent follow-up delivery")}</div><div className="d">{ui("选择任务执行期间发送新消息时的默认方式。", "Choose how messages are sent while an Agent task is running.")}</div></div>
            <select className="input agent-follow-up-setting" aria-label={ui("Agent 运行中发送", "Agent follow-up delivery")} value={followUpMode}
              onChange={event => {
                try { setFollowUpMode(event.currentTarget.value === "queue" ? "queue" : "steer"); }
                catch { showToast(ui("发送方式保存失败", "Could not save follow-up delivery")); }
              }}>
              <option value="steer">{ui("插队（默认）", "Steer (default)")}</option>
              <option value="queue">{ui("排到下一轮", "Queue next")}</option>
            </select>
          </div>
          <div className="setting-row">
            <div><div className="t">{ui("暗色模式", "Dark mode")}</div><div className="d">{ui("深蓝暗色调色板（鲸鱼娘暗色皮肤）", "Use the dark blue color palette.")}</div></div>
            <button className={"toggle" + (darkMode ? " on" : "")} onClick={() => setDarkMode(!darkMode)} role="switch" />
          </div>
          <div className="setting-row">
            <div><div className="t">{ui("月度预算", "Monthly budget")}</div><div className="d">{ui("用于资金页的预算进度与超支提示", "Track spending and show alerts on the Finances page.")}</div></div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="muted">¥</span>
              <input className="input" type="number" style={{ width: 120, minHeight: 40 }} value={state.settings.budget} onChange={(e) => setBudget(parseFloat(e.target.value) || 0)} />
            </div>
          </div>
          <div className="setting-row">
            <div><div className="t">{ui("减弱透明效果", "Reduce transparency")}</div><div className="d">{ui("关闭毛玻璃，改用纯色", "Use solid surfaces in place of frosted glass.")}</div></div>
            <button className={"toggle" + (state.settings.reduceTransparency ? " on" : "")} onClick={toggleReduce} role="switch" />
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-h"><h2><Icon name="lock" size={20} />{ui("启动锁", "App lock")}</h2></div>
        <LockSettings />
      </div>
      <div className="card">
        <div className="card-h"><h2><Icon name="gear" size={20} />{ui("关于", "About")}</h2></div>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>{APP_NAME} {ui("桌面端。数据存储于本机，任务文件通过 Rust 命令读写。", " desktop app. Workspace data and task files are stored locally.")}</p>
      </div>
    </>
  );
}

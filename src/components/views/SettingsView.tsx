import { BackgroundSettings } from "../Backgrounds";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AppState, RecordInput, todayStr } from "../../lib/types";
import { Icon } from "../../lib/icons";
import { getUsageStats } from "../../lib/db";
import { exportCsv, exportIcal, exportMarkdown, exportJsonLd } from "../../lib/export";
import { importCsvBill, importIcs, importJsonLd } from "../../lib/import";
import { Tag } from "../ui";
import { LockSettings } from "../LockScreen";
import { clearAndReload } from "../../lib/dataActions";
import { decodeBackup, encodeBackup } from "../../lib/backup";
import { previewLegacyRepair } from "../../lib/legacyRepair";

type ImportedRecord = { kind: "schedule" | "todo" | "txn"; input: RecordInput };
type ImportRecords = (records: ImportedRecord[]) => Promise<void>;

async function handleImport(file: File, format: "csv" | "ics" | "jsonld", importRecords: ImportRecords, showToast: (m: string) => void) {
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
    if (!records.length) { showToast(warning || "未找到可导入的记录，请检查文件格式"); return; }
    await importRecords(records);
    showToast(`已导入 ${records.length} 条记录${warning}`);
  } catch (error) {
    showToast("导入失败，原数据已保留：" + String(error));
  }
}

function UsageStatsCard() {
  const [stats, setStats] = useState({ calls: 0, token_in: 0, token_out: 0 });
  useEffect(() => { getUsageStats().then(setStats).catch(() => {}); }, []);
  const est = stats.token_in * 0.000001 + stats.token_out * 0.000002;
  return (
    <div>
      <div className="stat-grid" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
        <div className="stat"><div className="stat-label">调用次数</div><div className="stat-value">{stats.calls}</div></div>
        <div className="stat"><div className="stat-label">输入 tokens</div><div className="stat-value">{stats.token_in.toLocaleString()}</div></div>
        <div className="stat"><div className="stat-label">输出 tokens</div><div className="stat-value">{stats.token_out.toLocaleString()}</div></div>
        <div className="stat"><div className="stat-label">估算费用</div><div className="stat-value">≈ ¥{est.toFixed(2)}</div></div>
      </div>
      <div className="d" style={{ fontSize: 12, color: "var(--text-3)", marginTop: 8 }}>估算仅供参考，实际以 DeepSeek 官网实时价格为准。</div>
    </div>
  );
}

function DeepSeekSettings() {
  const [key, setKey] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    invoke<boolean>("has_api_key").then(setHasKey).catch((error) => { setHasKey(false); setMsg("密钥读取失败：" + String(error)); });
  }, []);
  const save = async () => {
    if (!key.trim()) { setMsg("请输入 Key"); return; }
    try { await invoke("save_api_key", { key }); setHasKey(true); setKey(""); setMsg("已保存到本机"); }
    catch (e) { setMsg(String(e)); }
  };
  const del = async () => {
    try { await invoke("delete_api_key"); setHasKey(false); setMsg("已删除"); }
    catch (e) { setMsg(String(e)); }
  };
  const test = async () => {
    setMsg("测试中…");
    try { const r = await invoke<string>("test_connection"); setMsg(r); }
    catch (e) { setMsg(String(e)); }
  };
  return (
    <div className="settings-list">
      <div className="setting-row">
        <div>
          <div className="t">DeepSeek API Key <Tag cls={hasKey ? "tag-income" : "tag-soft"}>{hasKey ? "已配置" : "未配置"}</Tag></div>
          <div className="d">Key 仅存于本机 Rust 侧，前端与日志不落 Key；模型 deepseek-flash</div>
        </div>
        {hasKey ? (
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-soft btn-sm" onClick={test}>测试连接</button>
            <button className="btn btn-danger btn-sm" onClick={del}>删除</button>
          </div>
        ) : (
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input className="input" type="password" placeholder="sk-…" style={{ width: 200, minHeight: 40 }} value={key} onChange={(e) => setKey(e.target.value)} />
            <button className="btn btn-primary btn-sm" onClick={save}>保存</button>
          </div>
        )}
      </div>
      {msg && <div className="setting-row"><div className="d">{msg}</div></div>}
    </div>
  );
}

export function SettingsView(props: { state: AppState; setBudget: (v: number) => void; toggleReduce: () => void; showToast: (m: string) => void; importRecords: ImportRecords; clearData: () => Promise<void>; restoreBackup: (state: AppState) => Promise<void>; repairLegacyData: (expected: AppState) => Promise<void>; darkMode: boolean; setDarkMode: (v: boolean) => void }) {
  const { state, setBudget, toggleReduce, showToast, importRecords, clearData, darkMode, setDarkMode } = props;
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
    try { await handleImport(file, format, importRecords, showToast); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const clear = async () => {
    if (busyRef.current || !confirm("确定清空全部数据？此操作不可恢复。")) return;
    busyRef.current = true; setBusy(true);
    try {
      await clearAndReload(clearData);
    } catch (error) {
      showToast("清空失败：" + String(error));
    } finally { busyRef.current = false; setBusy(false); }
  };
  const exportJson = () => {
    const blob = new Blob([encodeBackup(state)], { type: "application/json" });
    if (blob.size > 32 * 1024 * 1024) { showToast("备份超过 32 MiB，请减少附件后重试"); return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "个人工作台备份-" + todayStr() + ".json";
    a.click();
    URL.revokeObjectURL(a.href);
    showToast("已导出备份");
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
      <BackgroundSettings />
      <div className="card">
        <div className="card-h"><h2><Icon name="gear" size={20} />数据与备份</h2></div>
        <div className="settings-list">
          <div className="setting-row">
            <div><div className="t">业务 JSON 备份</div><div className="d">日程、待办及附件、流水、账户与工作台设置；不含音乐、登录凭证、纪念日、应用列表和复盘报告</div></div>
            <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={exportJson}><Icon name="download" size={16} />导出</button>
              <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => document.getElementById("backupImportFile")?.click()}>恢复备份</button>
            </div>
            <input id="backupImportFile" type="file" accept=".json" style={{ display: "none" }} onChange={event => { const file = event.target.files?.[0]; if (file) void restore(file); event.target.value = ""; }} />
          </div>
          <div className="setting-row">
            <div><div className="t">导出 CSV（记账流水）</div><div className="d">Excel / 表格软件可直接打开</div></div>
            <button className="btn btn-soft btn-sm" onClick={() => { exportCsv(state.txn, "记账流水-" + todayStr() + ".csv"); showToast("已导出 CSV"); }}>导出</button>
          </div>
          <div className="setting-row">
            <div><div className="t">检查旧导入数据</div><div className="d">预览日期格式和已导入流水的正负号修复；不能判断的内容保留供核对</div></div>
            <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => setRepair({ ...previewLegacyRepair(state), original: state })}>检查</button>
          </div>
          {repair && <div className="setting-row" style={{ display: "block" }}>
            <p role="status">可修复 {repair.changes.length} 处，需核对 {repair.issues.length} 处。建议先导出业务备份。</p>
            <div style={{ maxHeight: 240, overflowY: "auto" }}>
              {repair.changes.map((text, i) => <div key={`fix-${i}`}>{text}</div>)}
              {repair.issues.map((text, i) => <div key={`issue-${i}`}>{text}</div>)}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <button className="btn btn-primary btn-sm" disabled={busy || !repair.changes.length} onClick={() => void applyRepair()}>应用以上修复</button>
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setRepair(null)}>关闭预览</button>
            </div>
          </div>}
          <div className="setting-row">
            <div><div className="t">导出 iCal（日程）</div><div className="d">可导入系统日历 / 手机日历</div></div>
            <button className="btn btn-soft btn-sm" onClick={() => { exportIcal(state.schedule, "日程-" + todayStr() + ".ics"); showToast("已导出 iCal"); }}>导出</button>
          </div>
          <div className="setting-row">
            <div><div className="t">导出 Markdown / JSON-LD</div><div className="d">Markdown 汇总、Schema.org 结构化数据</div></div>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn btn-soft btn-sm" onClick={() => { exportMarkdown(state, "数据汇总-" + todayStr() + ".md"); showToast("已导出 Markdown"); }}>MD</button>
              <button className="btn btn-soft btn-sm" onClick={() => { exportJsonLd(state, "数据-" + todayStr() + ".jsonld"); showToast("已导出 JSON-LD"); }}>JSON-LD</button>
            </div>
          </div>
          <div className="setting-row">
            <div><div className="t">导入 CSV 账单</div><div className="d">解析支付宝 / 微信 / 银行导出的账单 CSV，追加为流水</div></div>
            <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => document.getElementById("csvImportFile")?.click()}><Icon name="upload" size={16} />导入</button>
            <input id="csvImportFile" type="file" accept=".csv,.txt" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f, "csv"); e.target.value = ""; }} />
          </div>
          <div className="setting-row">
            <div><div className="t">导入 iCal 日程</div><div className="d">导入 .ics 文件（系统日历 / 手机日历导出）</div></div>
            <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => document.getElementById("icsImportFile")?.click()}><Icon name="upload" size={16} />导入</button>
            <input id="icsImportFile" type="file" accept=".ics" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f, "ics"); e.target.value = ""; }} />
          </div>
          <div className="setting-row">
            <div><div className="t">导入 JSON-LD</div><div className="d">导入本应用导出的 schema.org 结构化数据</div></div>
            <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => document.getElementById("jsonldImportFile")?.click()}><Icon name="upload" size={16} />导入</button>
            <input id="jsonldImportFile" type="file" accept=".jsonld,.json" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f, "jsonld"); e.target.value = ""; }} />
          </div>
          <div className="setting-row">
            <div><div className="t">清空全部数据</div><div className="d">删除日程、待办、资金所有记录（不可恢复）</div></div>
            <button className="btn btn-danger btn-sm" disabled={busy} onClick={clear}>{busy ? "处理中…" : "清空"}</button>
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-h"><h2><Icon name="gear" size={20} />偏好设置</h2></div>
        <div className="settings-list">
          <div className="setting-row">
            <div><div className="t">暗色模式</div><div className="d">深蓝暗色调色板（鲸鱼娘暗色皮肤）</div></div>
            <button className={"toggle" + (darkMode ? " on" : "")} onClick={() => setDarkMode(!darkMode)} role="switch" />
          </div>
          <div className="setting-row">
            <div><div className="t">月度预算</div><div className="d">用于资金页的预算进度与超支提示</div></div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="muted">¥</span>
              <input className="input" type="number" style={{ width: 120, minHeight: 40 }} value={state.settings.budget} onChange={(e) => setBudget(parseFloat(e.target.value) || 0)} />
            </div>
          </div>
          <div className="setting-row">
            <div><div className="t">减弱透明效果</div><div className="d">关闭毛玻璃，改用纯色</div></div>
            <button className={"toggle" + (state.settings.reduceTransparency ? " on" : "")} onClick={toggleReduce} role="switch" />
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-h"><h2><Icon name="gear" size={20} />启动锁</h2></div>
        <LockSettings />
      </div>
      <div className="card">
        <div className="card-h"><h2><Icon name="chat" size={20} />AI（DeepSeek）</h2></div>
        <DeepSeekSettings />
      </div>
      <div className="card">
        <div className="card-h"><h2><Icon name="wallet" size={20} />用量统计</h2></div>
        <UsageStatsCard />
      </div>
      <div className="card">
        <div className="card-h"><h2><Icon name="gear" size={20} />关于</h2></div>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>个人工作台桌面端（Tauri 2.0 + React + TypeScript + Vite）。数据存储于本机，任务文件通过 Rust 命令读写。</p>
      </div>
    </>
  );
}

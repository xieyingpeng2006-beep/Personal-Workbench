import { BackgroundSettings } from "../Backgrounds";
import { ConfirmAction } from "../ConfirmAction";
import { setFollowUpMode, useFollowUpMode } from "../../lib/agentTurn";
import { LocalModelSettings } from "../LocalAgentControls";
import { LocalGpuSettings } from "../LocalGpuSettings";
import { setUiLocale, useLocale, type UiLocale } from "../../lib/locale";
import { useEffect, useRef, useState } from "react";
import { AccountInput, AppState, RecordInput, Txn, TxnInput, todayStr } from "../../lib/types";
import { Icon } from "../../lib/icons";
import { APP_NAME } from "../../lib/constants";
import { exportCsv, exportIcal, exportMarkdown, exportJsonLd } from "../../lib/export";
import { decodeCsvBytes, importIcs, importJsonLd, previewCsvBill, type CsvImportPreview } from "../../lib/import";
import { CsvImportDialog } from "../CsvImportDialog";
import { LockSettings } from "../LockScreen";
import { clearAndReload } from "../../lib/dataActions";
import { decodeBackup, encodeBackup, type BusinessBackupExtras } from "../../lib/backup";
import * as dbModule from "../../lib/db";
import { previewLegacyRepair } from "../../lib/legacyRepair";
import { MusicRhythmOptions } from "../music/MusicRhythmOptions";
import type { MusicRhythmMode } from "../../hooks/useRhythmMode";
import { AgentPermissionsSettings } from "../AgentPermissionsSettings";
import { AgentProfileSettings, type AgentProfileTab } from "../AgentProfileSettings";
import { useAgentProfile } from "../../lib/agentProfile";
import { knownModel, loadAgentOptions } from "../../lib/agentModels";
import { fetchProviderConfigId } from "../../lib/agentPermissions";
import {
  loadPublicSearchEngine,
  loadWebSearchSource,
  PUBLIC_SEARCH_ENGINES,
  savePublicSearchEngine,
  saveWebSearchSource,
  WEB_SEARCH_SETTINGS_CHANGED_EVENT,
  WEB_SEARCH_SOURCES,
  type PublicSearchEngine,
  type WebSearchSource,
} from "../../lib/webSearchSettings";

function SettingsAssistantModal({ tab, onClose }: { tab: AgentProfileTab; onClose: () => void }) {
  const { profile } = useAgentProfile();
  const [opts, setOpts] = useState(() => loadAgentOptions());
  const provider = opts.provider ?? "deepseek";
  const spec = opts.model ? knownModel(opts.model, provider) : undefined;
  const [configId, setConfigId] = useState<string | undefined>(undefined);
  useEffect(() => {
    let active = true;
    let seq = 0;
    const sync = () => {
      const id = ++seq;
      const nextOpts = loadAgentOptions();
      setOpts(nextOpts);
      const nextProvider = nextOpts.provider ?? "deepseek";
      void fetchProviderConfigId(nextProvider).then((cid) => {
        if (active && seq === id) setConfigId(cid);
      });
    };
    sync();
    window.addEventListener("wb-agent-options-changed", sync);
    window.addEventListener("wb-api-keys-changed", sync);
    window.addEventListener("storage", sync);
    return () => {
      active = false;
      window.removeEventListener("wb-agent-options-changed", sync);
      window.removeEventListener("wb-api-keys-changed", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return (
    <AgentProfileSettings
      profile={profile}
      initialTab={tab}
      activeTarget={opts.model ? { provider, model: opts.model, modelName: spec?.name || opts.model, ...(configId ? { configId } : {}) } : undefined}
      onClose={onClose}
    />
  );
}

type ImportedRecord = { kind: "schedule" | "todo" | "txn"; input: RecordInput };
type ImportRecords = (records: ImportedRecord[]) => Promise<void>;

async function handleImport(file: File, format: "ics" | "jsonld", importRecords: ImportRecords, showToast: (m: string) => void, ui: ReturnType<typeof useLocale>["t"]) {
  try {
    const text = await file.text();
    const records: ImportedRecord[] = [];
    const collect = (kind: ImportedRecord["kind"], input: RecordInput) => {
      records.push({ kind, input });
      return "";
    };
    if (format === "ics") importIcs(text, collect, () => {});
    else importJsonLd(text, collect, () => {});
    if (!records.length) { showToast(ui("未找到可导入的记录，请检查文件格式", "No records found. Check the file format.")); return; }
    await importRecords(records);
    showToast(ui(`已导入 ${records.length} 条记录`, `Imported ${records.length} records`));
  } catch (error) {
    showToast(ui("导入失败，原数据已保留：", "Import failed. Original data was kept: ") + String(error));
  }
}

export function SettingsView(props: {
  keepPlayerDock: boolean; onChangePlayerDock: (keep: boolean) => void;
  rhythmMode: MusicRhythmMode; onChangeRhythmMode: (mode: MusicRhythmMode) => void;
  state: AppState; setBudget: (v: number) => void; toggleReduce: () => void; showToast: (m: string) => void;
  importRecords: ImportRecords;
  commitCsvImport?: (txns: TxnInput[], newAccounts: AccountInput[], sourceName: string) => Promise<unknown>;
  undoCsvImportBatch?: (batchId: string, deleteTxnIds: string[], confirmedSnapshots?: import("../../lib/types").Txn[], expected?: { expectedAbsentIds?: string[]; expectedModifiedSnapshots?: import("../../lib/types").Txn[] }) => Promise<void>;
  clearData: () => Promise<void>; restoreBackup: (state: AppState, extras?: BusinessBackupExtras) => Promise<void>;
  repairLegacyData: (expected: AppState) => Promise<void>; darkMode: boolean; setDarkMode: (v: boolean) => void;
}) {
  const { locale, t: ui } = useLocale();
  const { state, setBudget, toggleReduce, showToast, importRecords, clearData, darkMode, setDarkMode, keepPlayerDock, onChangePlayerDock } = props;
  const [assistantDialogTab, setAssistantDialogTab] = useState<AgentProfileTab | null>(null);
  const followUpMode = useFollowUpMode();
  const [webSource, setWebSource] = useState<WebSearchSource>(() => loadWebSearchSource());
  const [publicEngine, setPublicEngine] = useState<PublicSearchEngine>(() => loadPublicSearchEngine());
  useEffect(() => {
    const sync = () => {
      setWebSource(loadWebSearchSource());
      setPublicEngine(loadPublicSearchEngine());
    };
    window.addEventListener(WEB_SEARCH_SETTINGS_CHANGED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(WEB_SEARCH_SETTINGS_CHANGED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const webSourceInfo = WEB_SEARCH_SOURCES.find(source => source.id === webSource) ?? WEB_SEARCH_SOURCES[0];
  const publicEngineInfo = PUBLIC_SEARCH_ENGINES.find(engine => engine.id === publicEngine) ?? PUBLIC_SEARCH_ENGINES[0];
  const [busy, setBusy] = useState(false);
  const [pendingAudio, setPendingAudio] = useState(0);
  // 旧调用方/测试可能只 mock 了部分 db 导出；访问缺失导出时回退到页面状态。
  let loadFreshTxns: (() => Promise<Txn[]>) | undefined;
  try {
    const loader = (dbModule as unknown as { loadAllFromDb?: () => Promise<AppState> }).loadAllFromDb;
    if (typeof loader === "function") loadFreshTxns = async () => (await loader()).txn;
  } catch {
    loadFreshTxns = undefined;
  }
  useEffect(() => { void import("../../lib/db").then(async db=>setPendingAudio((await db.pendingJournalDeletes()).length)).catch(()=>{}); }, []);
  const retryCleanup = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const { failedAudioFiles } = await (await import("../../lib/db")).retryJournalDeletes();
      setPendingAudio(failedAudioFiles);
      showToast(failedAudioFiles ? "仍有录音文件未能清理，请稍后重试" : "清理完成，仍有引用的录音已保留");
    } catch { showToast("未能重试清理录音"); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const busyRef = useRef(false);
  const [repair, setRepair] = useState<(ReturnType<typeof previewLegacyRepair> & { original: AppState }) | null>(null);
  const [csvDialog, setCsvDialog] = useState<{ preview: CsvImportPreview | null; tab: "preview" | "batches" } | null>(null);
  const applyRepair = async () => {
    if (!repair || busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try { await props.repairLegacyData(repair.original); setRepair(null); }
    catch (error) { showToast("修复失败，原数据已保留：" + String(error)); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const openCsvPreview = async (file: File) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try {
      const text = typeof file.arrayBuffer === "function"
        ? decodeCsvBytes(new Uint8Array(await file.arrayBuffer()))
        : await file.text();
      const preview = previewCsvBill(text, state.txn, state.accounts, file.name || "账单.csv");
      setCsvDialog({ preview, tab: "preview" });
    } catch (error) {
      showToast(ui("CSV 解析失败，原数据已保留：", "CSV parse failed: ") + String(error));
    } finally { busyRef.current = false; setBusy(false); }
  };
  const importFile = async (file: File, format: "ics" | "jsonld") => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try { await handleImport(file, format, importRecords, showToast, ui); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const clear = async () => {
    if (busyRef.current) return;
    let summaryText = ui(
      `日程 ${state.schedule.length} 条、待办 ${state.todo.length} 条、流水 ${state.txn.length} 条、账户 ${state.accounts.length} 个（以及任务中心、早晚简报、日记与账单导入批次）`,
      `${state.schedule.length} events, ${state.todo.length} tasks, ${state.txn.length} transactions, ${state.accounts.length} accounts (plus task center, briefings, journal, and import batches)`,
    );
    try {
      let counter: typeof dbModule.countClearableBusinessData | undefined;
      try {
        counter = (dbModule as { countClearableBusinessData?: typeof dbModule.countClearableBusinessData }).countClearableBusinessData;
      } catch {
        counter = undefined;
      }
      if (typeof counter === "function") {
        const counts = await counter();
        const audioNote = counts.exclusiveAudioCount || counts.sharedAudioCount
          ? `；其中日记独占录音 ${counts.exclusiveAudioCount} 个将被一并删除，与会话共享的录音 ${counts.sharedAudioCount} 个将保留`
          : "";
        summaryText =
          `本次将永久删除：\n` +
          `• 日程 ${counts.schedule} 条、待办 ${counts.todo} 条、流水 ${counts.txn} 条、账户 ${counts.accounts} 个\n` +
          `• 任务中心 ${counts.tasks} 项、早晚简报 ${counts.briefReports} 份、日记 ${counts.journalEntries} 篇、账单导入批次 ${counts.financeImportBatches} 批${audioNote}\n` +
          `• 未受影响：音乐曲库与歌单、登录凭证、助手会话与记忆、纪念日、应用列表和复盘报告\n` +
          `• 注意：业务 JSON 备份不包含录音音频原文件，请先导出重要录音与完整业务备份。`;
      }
    } catch (error) {
      showToast(ui("无法统计待清空范围，已中止操作：", "Could not inspect clear scope: ") + String(error));
      return;
    }
    if (!confirm(ui(`确定清空以下全部业务数据？此操作不可恢复。\n\n${summaryText}`, `Permanently clear workspace data?\n\n${summaryText}`))) return;
    busyRef.current = true; setBusy(true);
    try {
      await clearAndReload(clearData);
    } catch (error) {
      showToast(ui("清空失败（未全部成功，请核查）：", "Could not clear data: ") + String(error));
    } finally { busyRef.current = false; setBusy(false); }
  };
  const exportJson = async () => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try {
      let extras: BusinessBackupExtras | undefined;
      let loader: typeof dbModule.loadBusinessExtrasForBackup | undefined;
      try {
        loader = (dbModule as { loadBusinessExtrasForBackup?: typeof dbModule.loadBusinessExtrasForBackup }).loadBusinessExtrasForBackup;
      } catch {
        loader = undefined;
      }
      if (typeof loader === "function") {
        extras = await loader();
      }
      const blob = new Blob([encodeBackup(state, extras)], { type: "application/json" });
      if (blob.size > 32 * 1024 * 1024) { showToast(ui("备份超过 32 MiB，请减少附件后重试", "Backup exceeds 32 MiB. Reduce attachments and retry.")); return; }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "个人工作台备份-" + todayStr() + ".json";
      a.click();
      URL.revokeObjectURL(a.href);
      showToast(extras ? ui("已导出完整业务备份", "Full business backup exported") : ui("已导出备份", "Backup exported"));
    } catch (error) {
      showToast(ui("导出失败：", "Export failed: ") + String(error));
    } finally { busyRef.current = false; setBusy(false); }
  };
  const restore = async (file: File) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try {
      if (file.size > 32 * 1024 * 1024) throw Error("备份超过 32 MiB，请拆分附件后重试");
      const parsed = decodeBackup(await file.text(), state);
      const next = parsed.state;
      const extrasPart = parsed.extras
        ? `\n任务中心 ${parsed.extras.taskCenter.tasks.length} 项、早晚简报 ${parsed.extras.briefReports.length} 份、日记 ${parsed.extras.journalEntries.length} 篇、账单导入批次 ${parsed.extras.financeImportBatches.length} 批`
        : "";
      const summary = `日程 ${next.schedule.length} 条、待办 ${next.todo.length} 条、流水 ${next.txn.length} 条、账户 ${next.accounts.length} 个${extrasPart}`;
      if (!confirm(`恢复“${file.name}”？\n${summary}${parsed.warning ? "\n" + parsed.warning : ""}\n将覆盖所含业务数据、预算、减少透明设置与任务文件路径。音乐、登录凭证和助手会话不受影响。`)) return;
      await props.restoreBackup(next, parsed.extras);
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
      <AgentPermissionsSettings showToast={showToast} onOpenAssistantDialog={(tab) => setAssistantDialogTab(tab)} />
      <div className="card" id="web-search-settings">
        <div className="card-h"><h2><Icon name="globe" size={20} />{ui("联网搜索", "Web search")}</h2></div>
        <div className="settings-list">
          <label className="setting-row">
            <div>
              <div className="t">{ui("默认联网搜索来源", "Default web search source")}</div>
              <div className="d">{ui(
                "自动路由优先使用模型内置联网，模型不支持、未连接或离线时回退公共检索；仅公共检索只发送本轮查询词，不发送对话历史、附件或本机资料；模型联网会发送当前问题与按权限过滤的对话上下文，并按服务商规则计费。",
                "Auto route prefers the model's built-in web search and falls back to public search when the model is unsupported, disconnected, or offline. Public search only sends the current query. Model web search sends the current question and permission-filtered conversation context; provider charges may apply.",
              )}</div>
            </div>
            <select className="input settings-web-search-source" aria-label={ui("默认联网搜索来源", "Default web search source")} value={webSource}
              onChange={event => {
                const next = event.currentTarget.value as WebSearchSource;
                setWebSource(next);
                saveWebSearchSource(next);
              }}>
              {WEB_SEARCH_SOURCES.map(source => <option key={source.id} value={source.id}>{locale === "en" ? source.labelEn : source.label}</option>)}
            </select>
          </label>
          <label className="setting-row">
            <div>
              <div className="t">{ui("公共检索引擎", "Public search engine")}</div>
              <div className="d">{ui(
                "用于仅公共检索、自动回退，以及「公共搜索」命令和读取公开网页；切换后对已打开的 Agent 面板立即生效。",
                "Used for public-only search, automatic fallbacks, the public search command, and reading public web pages. Changes apply immediately to open Agent panels.",
              )}</div>
            </div>
            <select className="input settings-web-search-engine" aria-label={ui("公共检索引擎", "Public search engine")} value={publicEngine}
              onChange={event => {
                const next = event.currentTarget.value as PublicSearchEngine;
                setPublicEngine(next);
                savePublicSearchEngine(next);
              }}>
              {PUBLIC_SEARCH_ENGINES.map(engine => <option key={engine.id} value={engine.id}>{locale === "en" ? engine.labelEn : engine.label}</option>)}
            </select>
          </label>
          <p className="settings-web-search-detail">
            <span>{ui("当前来源：", "Current source: ")}{locale === "en" ? webSourceInfo.labelEn : webSourceInfo.label} — {locale === "en" ? webSourceInfo.detailEn : webSourceInfo.detail}</span>
            <span>{ui("公共检索引擎：", "Public engine: ")}{locale === "en" ? publicEngineInfo.labelEn : publicEngineInfo.label} — {locale === "en" ? publicEngineInfo.detailEn : publicEngineInfo.detail}</span>
          </p>
        </div>
      </div>
      <div className="card" id="local-model-settings">
        <div className="card-h"><h2 tabIndex={-1}><Icon name="gear" size={20} />{ui("本地模型", "Local models")}</h2></div>
        <div className="settings-list"><div className="agent-local-settings"><LocalModelSettings showToast={showToast} /><LocalGpuSettings /></div></div>
      </div>
      <div className="card">
        <div className="card-h"><h2><Icon name="gear" size={20} />{ui("数据与备份", "Data and backups")}</h2></div>
        <div className="settings-list">
          <div className="setting-row">
            <div><div className="t">{ui("业务 JSON 备份", "Workspace JSON backup")}</div><div className="d">{ui("包含日程、待办及附件、流水、账户、设置、任务中心、早晚简报、日记文本与账单导入批次；不含录音原文件、音乐、凭据、会话、纪念日、应用列表和复盘报告", "Includes events, tasks, attachments, transactions, accounts, settings, task center, briefings, journal text, and CSV import batches. Excludes raw audio files, music, credentials, chats, anniversaries, app lists, and reviews.")}</div></div>
            <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void exportJson()}><Icon name="download" size={16} />{ui("导出", "Export")}</button>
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
            <div><div className="t">{ui("导入 CSV 账单", "Import CSV statements")}</div><div className="d">{ui("识别本应用六列格式及支付宝 / 微信 / 银行账单，支持预览、账户映射、疑重检测与批次撤销", "Preview Hourchord 6-column and third-party CSV bills with account mapping, duplicate checks, and batch undo.")}</div></div>
            <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
              <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => document.getElementById("csvImportFile")?.click()}><Icon name="upload" size={16} />{ui("预览导入", "Preview & import")}</button>
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setCsvDialog({ preview: null, tab: "batches" })}>{ui("导入批次", "Batches")}</button>
            </div>
            <input id="csvImportFile" type="file" accept=".csv,.txt" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void openCsvPreview(f); e.target.value = ""; }} />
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
            <div><div className="t">{ui("清空全部业务数据", "Clear all workspace data")}</div><div className="d">{ui("清空日程、待办、流水、账户、任务中心、早晚简报、日记（含独占录音）与账单导入批次；保留音乐、凭据、助手会话与共享录音", "Permanently clears events, tasks, finances, task center, briefings, journal entries (plus exclusive audio), and import batches. Keeps music, credentials, chats, and shared audio.")}</div></div>
            {pendingAudio>0 && <button className="btn btn-soft btn-sm" disabled={busy} onClick={retryCleanup}>重试清理录音（{pendingAudio}）</button>}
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
      {assistantDialogTab && <SettingsAssistantModal tab={assistantDialogTab} onClose={() => setAssistantDialogTab(null)} />}
      {csvDialog && (
        <CsvImportDialog
          preview={csvDialog.preview}
          initialTab={csvDialog.tab}
          accounts={state.accounts}
          txns={state.txn}
          loadTxns={loadFreshTxns}
          onCommit={async (txns, newAccounts, sourceName) => {
            try {
              if (props.commitCsvImport) {
                await props.commitCsvImport(txns, newAccounts, sourceName);
              } else {
                await importRecords(txns.map((input) => ({ kind: "txn", input })));
              }
              showToast(ui(`已导入 ${txns.length} 条流水`, `Imported ${txns.length} transactions`));
            } catch (error) {
              showToast(ui("导入失败，原数据已保留：", "Import failed. Original data was kept: ") + String(error));
              throw error;
            }
          }}
          onUndoBatch={async (batchId, deleteIds, confirmedSnapshots, expected) => {
            if (!props.undoCsvImportBatch) throw Error(ui("当前视图不支持撤销导入批次", "Batch undo is unavailable in this view"));
            await props.undoCsvImportBatch(batchId, deleteIds, confirmedSnapshots, expected);
            showToast(ui(`已撤销导入批次（移除 ${deleteIds.length} 条）`, `Undid import batch (${deleteIds.length} removed)`));
          }}
          onClose={() => setCsvDialog(null)}
        />
      )}
    </>
  );
}

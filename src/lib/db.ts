import { validateExtras } from "./backup";
import { replaceCenterSnapshot } from "./taskCenter";
import { timing } from "./todoTiming";
import { API_CARD_DAYS, fillCenterDays, ledgerApiProviders, totalTokens, usageBounds, usageIdentity, usageRange, USAGE_PAGE_SIZE, USAGE_PREVIEW_SIZE, type LedgerApiProvider, type UsageEntry, type UsageFilter } from "./usageCenter";
import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import type { AgentSession, AgentSessionSummary } from "./agentConversation";
import type { AgentMode } from "./agentWork";
import { fillUsageDays, usageWindow, type UsageDashboard, type UsageDay, type UsageTotal } from "./agentUsage";
import { isSensitiveMemoryText } from "./agentPermissions";
import type { BackupBriefReport, BackupFinanceBatch, BackupJournalEntry, BusinessBackupExtras } from "./backup";
import type { ScheduleEvent, TodoItem, Txn, Account, Settings, AppState, AttachmentMeta } from "./types";

const workbenchDb = "sqlite:workbench.db";
// Tauri preloads the pool before mounting the WebView. A JS wrapper can be
// recreated after a module refresh without reconnecting or replacing the pool.
const connection = () => Database.get(workbenchDb);
const hotData = import.meta.hot?.data;
const startup = (hotData?.sqliteStartup as { ready: boolean } | undefined) ?? { ready: false };
if (hotData) hotData.sqliteStartup = startup;

type Writer = Pick<Database, "execute">;
type Statement = { query: string; values: unknown[]; expectedRows?: number };

export async function loadAgentSessions(): Promise<AgentSessionSummary[]> {
  return connection().select<AgentSessionSummary[]>("SELECT id,mode,title,updated_at AS updated,CASE WHEN json_valid(payload) THEN COALESCE(json_extract(payload,'$.pinned'),0) ELSE 0 END AS pinned,CASE WHEN json_valid(payload) THEN json_extract(payload,'$.surface') END AS surface,CASE WHEN json_valid(payload) THEN json_extract(payload,'$.origin') END AS origin FROM agent_session ORDER BY updated_at DESC");
}
export async function loadAgentSession(id: string): Promise<AgentSession> {
    const rows = await connection().select<{ payload: string }[]>("SELECT payload FROM agent_session WHERE id=$1", [id]);
    if (!rows.length) throw Error("会话不存在");
    const value = JSON.parse(rows[0].payload) as AgentSession;
    if (!value || value.id !== id || !["chat", "work"].includes(value.mode) || !Array.isArray(value.chat) || !Array.isArray(value.history) || !Array.isArray(value.plan) || !Array.isArray(value.artifacts)) throw Error("会话数据损坏，原记录已保留");
    return value;
}
export async function loadImportMetadata(ids: string[]) {
  type Metadata = { id: string; title: string; updated: number; origin: string | null; pinned: number | null; titleLocked: number | null };
  if (!ids.length) return [] as Metadata[];
  return connection().select<Metadata[]>(`SELECT id,title,updated_at AS updated,
    CASE WHEN json_valid(payload) THEN json_extract(payload,'$.origin') END AS origin,
    CASE WHEN json_valid(payload) THEN json_extract(payload,'$.pinned') END AS pinned,
    CASE WHEN json_valid(payload) THEN json_extract(payload,'$.titleLocked') END AS titleLocked
    FROM agent_session WHERE id IN (${ids.map((_, index) => `$${index + 1}`).join(",")})`, ids);
}
export async function saveAgentSession(session: AgentSession): Promise<void> {
  await connection().execute("INSERT INTO agent_session(id, mode, title, payload, updated_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET mode=$2,title=$3,payload=$4,updated_at=$5", [session.id, session.mode, session.title, JSON.stringify(session), session.updated]);
}
export async function saveImportedDeepSeekSessions(sessions: readonly AgentSession[]): Promise<void> {
  await transaction(async writer => {
    for (const session of sessions) {
      await writer.execute(`INSERT INTO agent_session(id,mode,title,payload,updated_at) VALUES($1,'chat',$2,$3,$4)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title,payload=excluded.payload,updated_at=excluded.updated_at
        WHERE CASE WHEN json_valid(agent_session.payload) THEN json_extract(agent_session.payload,'$.origin') = 'deepseek-web' ELSE 0 END
        AND excluded.updated_at > agent_session.updated_at`, [session.id, session.title, JSON.stringify(session), session.updated]);
    }
  });
}
export async function deleteAgentSessions(
  ids: string[],
  memoryMode: "keep" | "delete" = "keep",
  keepSharedIds?: readonly string[],
): Promise<void> {
  const unique = [...new Set(ids)];
  if (!unique.length) return;
  let hasMemoryTable = false;
  try {
    const tables = await connection().select<{ name: string }[]>("SELECT name FROM sqlite_master WHERE type='table' AND name='memory'");
    hasMemoryTable = tables.length > 0;
  } catch {
    hasMemoryTable = false;
  }
  const keepSet = new Set(keepSharedIds ?? []);
  await transaction(async writer => {
    for (const id of unique) {
      if (hasMemoryTable) {
        if (memoryMode === "delete") {
          await writer.execute("DELETE FROM memory WHERE source_session_id=$1", [id]);
        } else {
          // 事务内 fail-closed：除非显式在白名单 keepSharedIds 中确认保留共享，否则解除关联时同步撤回远程共享。
          if (keepSet.size > 0) {
            const list = [...keepSet];
            const placeholders = list.map((_, idx) => `$${idx + 2}`).join(",");
            await writer.execute(
              `UPDATE memory SET share_remote=0, share_meta=NULL WHERE source_session_id=$1 AND id NOT IN (${placeholders})`,
              [id, ...list],
            );
          } else {
            await writer.execute("UPDATE memory SET share_remote=0, share_meta=NULL WHERE source_session_id=$1", [id]);
          }
          await writer.execute("UPDATE memory SET source_session_id=NULL WHERE source_session_id=$1", [id]);
        }
      }
      await writer.execute("DELETE FROM agent_session WHERE id=$1", [id]);
    }
  });
  if (hasMemoryTable && typeof window !== "undefined") {
    memoryChanged("chat");
    memoryChanged("work");
  }
}

type TransactionWriter = Writer & {
  requireOne: (query: string, values: unknown[]) => void;
  requireCount: (query: string, values: unknown[], expectedRows: number) => void;
};
async function transaction(work: (writer: TransactionWriter) => Promise<void>): Promise<void> {
  const statements: Statement[] = [];
  const writer: TransactionWriter = {
    requireOne(query, values) { statements.push({ query, values, expectedRows: 1 }); },
    requireCount(query, values, expectedRows) { statements.push({ query, values, expectedRows }); },
    async execute(query, values = []) {
      statements.push({ query, values });
      return { rowsAffected: 0, lastInsertId: 0 };
    },
  };
  await work(writer);
  await invoke("execute_transaction", { statements });
}

/* 附件 JSON 解析（容错：非数组/缺字段返回 undefined） */
function parseAttachments(v: unknown): AttachmentMeta[] | undefined {
  if (!v) return undefined;
  try {
    const arr = JSON.parse(String(v));
    if (!Array.isArray(arr)) return undefined;
    const ok = arr.filter((a) => a && typeof a.name === "string" && typeof a.dataUrl === "string");
    return ok.length ? (ok as AttachmentMeta[]) : undefined;
  } catch {
    return undefined;
  }
}

export async function initDb(): Promise<boolean> {
  try {
    await connection().select("SELECT 1 AS ready");
    startup.ready = true;
    return true;
  } catch (e) {
    console.error("[db] SQLite 初始化失败，回退 localStorage:", e);
    startup.ready = false;
    return false;
  }
}

export function isDbReady(): boolean {
  return startup.ready;
}

/* ---------- 行映射（DB 英文列 → 前端中文字段） ---------- */
type Row = Record<string, unknown>;
function rowToSchedule(r: Row): ScheduleEvent {
  return {
    id: String(r.id),
    标题: String(r.title ?? ""),
    日期: String(r.date ?? ""),
    开始时间: String(r.start_time ?? ""),
    结束时间: String(r.end_time ?? ""),
    全天: !!r.all_day,
    地点: String(r.location ?? ""),
    备注: String(r.note ?? ""),
    remind: !!r.remind,
    attachments: parseAttachments(r.attachments),
  };
}
function rowToTodo(r: Row): TodoItem {
  return {
    id: String(r.id),
    标题: String(r.title ?? ""),
    优先级: (String(r.priority ?? "P2") as TodoItem["优先级"]),
    截止日期: String(r.due_date ?? ""),
    timing: timing(r.timing, String(r.due_date ?? "")),
    状态: (String(r.status ?? "待办") as TodoItem["状态"]),
    备注: String(r.note ?? ""),
    parent_id: String(r.parent_id ?? ""),
    focus: !!r.focus,
    attachments: parseAttachments(r.attachments),
  };
}
function rowToAccount(r: Row): Account {
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    type: String(r.type ?? "现金"),
    balance: Number(r.balance ?? 0),
    archived: !!r.archived,
  };
}
function rowToTxn(r: Row): Txn {
  return {
    id: String(r.id),
    类型: (String(r.kind ?? "支出") as Txn["类型"]),
    金额: Number(r.amount ?? 0),
    分类: String(r.category ?? ""),
    账户: String(r.account ?? ""),
    日期: String(r.date ?? ""),
    备注: String(r.note ?? ""),
  };
}

/* ---------- 全量读取 ---------- */
export async function loadAllFromDb(): Promise<AppState> {
  const db = connection();
  const schedule = (await db.select<Row[]>("SELECT * FROM schedule_event")).map(rowToSchedule);
  const todo = (await db.select<Row[]>("SELECT * FROM todo_item")).map(rowToTodo);
  const txn = (await db.select<Row[]>("SELECT * FROM txn")).map(rowToTxn);
  const accounts = (await db.select<Row[]>("SELECT * FROM account")).map(rowToAccount);
  const meta = await db.select<Row[]>("SELECT key, value FROM meta");
  const settings: Settings = { budget: 5000, reduceTransparency: false, taskFile: "" };
  for (const m of meta) {
    const k = String(m.key);
    const v = String(m.value ?? "");
    if (k === "budget") settings.budget = Number.isFinite(Number(v)) ? Number(v) : 5000;
    else if (k === "reduceTransparency") settings.reduceTransparency = v === "true";
    else if (k === "taskFile") settings.taskFile = v;
  }
  return { schedule, todo, txn, accounts, settings };
}

async function writeSettings(settings: Settings, writer: Writer): Promise<void> {
  const upsert = (k: string, v: string) =>
    writer.execute("INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = $2", [k, v]);
  await upsert("budget", String(settings.budget));
  await upsert("reduceTransparency", String(settings.reduceTransparency));
  await upsert("taskFile", settings.taskFile);
  await upsert("initialized", "true");
}

export async function saveSettingsToDb(settings: Settings): Promise<void> {
  await transaction((writer) => writeSettings(settings, writer));
}

export async function hasStoredState(): Promise<boolean> {
  const rows = await connection().select<Row[]>("SELECT key FROM meta WHERE key IN ('initialized', 'budget', 'reduceTransparency', 'taskFile') LIMIT 1");
  return rows.length > 0;
}

/* ---------- 日程 CRUD ---------- */
export async function upsertSchedule(e: ScheduleEvent, writer: Writer = connection()): Promise<void> {
  await writer.execute(
    `INSERT INTO schedule_event (id, title, date, start_time, end_time, all_day, location, note, remind, attachments)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT(id) DO UPDATE SET title=$2, date=$3, start_time=$4, end_time=$5, all_day=$6, location=$7, note=$8, remind=$9, attachments=$10`,
    [e.id, e.标题, e.日期, e.开始时间, e.结束时间, e.全天 ? 1 : 0, e.地点, e.备注, e.remind ? 1 : 0, JSON.stringify(e.attachments ?? [])],
  );
}
export async function deleteSchedule(id: string, writer: Writer = connection()): Promise<void> {
  await writer.execute("DELETE FROM schedule_event WHERE id = $1", [id]);
}

/* ---------- 待办 CRUD ---------- */
export async function upsertTodo(e: TodoItem, writer: Writer = connection()): Promise<void> {
  await writer.execute(
    `INSERT INTO todo_item (id, title, priority, due_date, status, note, parent_id, focus, attachments, timing)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT(id) DO UPDATE SET title=$2, priority=$3, due_date=$4, status=$5, note=$6, parent_id=$7, focus=$8, attachments=$9, timing=$10`,
    [e.id, e.标题, e.优先级, e.截止日期, e.状态, e.备注, e.parent_id, e.focus ? 1 : 0, JSON.stringify(e.attachments ?? []), JSON.stringify(timing(e.timing, e.截止日期)) ?? ""],
  );
}
export async function deleteTodo(id: string, writer?: Writer): Promise<void> {
  const remove = async (target: Writer) => {
    await target.execute("UPDATE todo_item SET parent_id='' WHERE parent_id=$1", [id]);
    await target.execute("DELETE FROM todo_item WHERE id = $1", [id]);
  };
  if (writer) await remove(writer); else await transaction(remove);
}

/* ---------- 账户 CRUD ---------- */
export async function upsertAccount(a: Account, writer: Writer = connection()): Promise<void> {
  await writer.execute(
    `INSERT INTO account (id, name, type, balance, archived) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT(id) DO UPDATE SET name=$2, type=$3, balance=$4, archived=$5`,
    [a.id, a.name, a.type, a.balance, a.archived ? 1 : 0],
  );
}
export async function deleteAccount(id: string, writer: Writer = connection()): Promise<void> {
  await writer.execute("DELETE FROM account WHERE id = $1", [id]);
}

/* ---------- 资金 CRUD ---------- */
export async function upsertTxn(e: Txn, writer: Writer = connection()): Promise<void> {
  await writer.execute(
    `INSERT INTO txn (id, kind, amount, category, account, date, note)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT(id) DO UPDATE SET kind=$2, amount=$3, category=$4, account=$5, date=$6, note=$7`,
    [e.id, e.类型, e.金额, e.分类, e.账户, e.日期, e.备注],
  );
}
export async function deleteTxn(id: string, writer: Writer = connection()): Promise<void> {
  await writer.execute("DELETE FROM txn WHERE id = $1", [id]);
}

/* ---------- 批量写入（导入 / 首次种子 / 清空重建） ---------- */
async function clearRecords(writer: Writer): Promise<void> {
  for (const table of ["schedule_event", "todo_item", "txn", "account"]) {
    await writer.execute(`DELETE FROM ${table}`);
  }
}

export async function bulkWrite(state: AppState, extras?: BusinessBackupExtras): Promise<void> {
  // 必须在任何写入前完整校验全部扩展区块（任务、历史、seen、简报、日记、批次），
  // 而不是只检查 taskCenter；任何错误都直接拒绝，事务与现有数据保持原状。
  const normalized = extras && validateExtras(extras);
  const center = normalized?.taskCenter;
  await transaction(async (writer) => {
    await clearRecords(writer);
    for (const e of state.schedule) await upsertSchedule(e, writer);
    for (const e of state.todo) await upsertTodo(e, writer);
    for (const e of state.txn) await upsertTxn(e, writer);
    for (const a of state.accounts) await upsertAccount(a, writer);
    await writeSettings(state.settings, writer);
    if (normalized) {
      await writer.execute(
        "UPDATE task_center SET revision=revision+1,payload=$1 WHERE id=1",
        [JSON.stringify(center)],
      );
      await writer.execute("DELETE FROM brief_report");
      for (const report of normalized.briefReports) {
        await writer.execute(
          "INSERT INTO brief_report (id, day, period, title, content, source, related_json, content_hash, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
          [
            report.id,
            report.day,
            report.period,
            report.title,
            report.content,
            report.source,
            report.related_json,
            report.content_hash,
            report.created_at,
          ],
        );
      }
      await writer.execute("DELETE FROM journal_entry");
      for (const entry of normalized.journalEntries) {
        await writer.execute(
          "INSERT INTO journal_entry (id, day, title, content, kind, source_session_id, audio_id, audio_name, audio_duration_ms, transcript_status, transcript_note, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
          [
            entry.id,
            entry.day,
            entry.title,
            entry.content,
            entry.kind,
            entry.source_session_id,
            entry.audio_id,
            entry.audio_name,
            entry.audio_duration_ms,
            entry.transcript_status,
            entry.transcript_note,
            entry.created_at,
            entry.updated_at,
          ],
        );
      }
      await writer.execute("DELETE FROM finance_import_batch");
      for (const batch of normalized.financeImportBatches) {
        await writer.execute(
          "INSERT INTO finance_import_batch (id, source_name, created_at, status, undone_at, records_json) VALUES ($1,$2,$3,$4,$5,$6)",
          [batch.id, batch.source_name, batch.created_at, batch.status, batch.undone_at, batch.records_json],
        );
      }
    }
  });
  if (center) replaceCenterSnapshot(center);
  if (normalized && typeof window !== "undefined") {
    window.dispatchEvent(new Event("wb-briefings-changed"));
    window.dispatchEvent(new Event("wb-journal-changed"));
  }
}

export async function loadBusinessExtrasForBackup(): Promise<BusinessBackupExtras> {
  const db = connection();
  const [tcRows, briefRows, journalRows, batchRows] = await Promise.all([
    db.select<{ payload: string }[]>("SELECT payload FROM task_center WHERE id=1"),
    db.select<Row[]>("SELECT id, day, period, title, content, source, related_json, content_hash, created_at FROM brief_report ORDER BY day DESC, created_at DESC, id DESC"),
    db.select<Row[]>("SELECT id, day, title, content, kind, source_session_id, audio_id, audio_name, audio_duration_ms, transcript_status, transcript_note, created_at, updated_at FROM journal_entry ORDER BY day DESC, created_at DESC, id DESC"),
    db.select<Row[]>("SELECT id, source_name, created_at, status, undone_at, records_json FROM finance_import_batch ORDER BY created_at DESC, id DESC"),
  ]);
  let taskCenter: BusinessBackupExtras["taskCenter"] = { tasks: [], history: [], seen: {} };
  if (tcRows[0]?.payload) {
    const parsed = JSON.parse(String(tcRows[0].payload)) as { tasks?: unknown[]; history?: unknown[]; seen?: Record<string, string> };
    taskCenter = {
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      history: Array.isArray(parsed.history) ? parsed.history : [],
      seen: parsed.seen && typeof parsed.seen === "object" ? parsed.seen : {},
    };
  }
  const briefReports: BackupBriefReport[] = briefRows.map((r) => ({
    id: String(r.id),
    day: String(r.day ?? ""),
    period: r.period === "evening" ? "evening" : "morning",
    title: String(r.title ?? ""),
    content: String(r.content ?? ""),
    source: r.source === "scheduled" || r.source === "task_manual" ? r.source : "manual",
    related_json: String(r.related_json ?? "{}"),
    content_hash: String(r.content_hash ?? ""),
    created_at: Number(r.created_at ?? 0),
  }));
  const journalEntries: BackupJournalEntry[] = journalRows.map((r) => ({
    id: String(r.id),
    day: String(r.day ?? ""),
    title: String(r.title ?? ""),
    content: String(r.content ?? ""),
    kind: r.kind === "reply" || r.kind === "audio" ? r.kind : "text",
    source_session_id: r.source_session_id == null ? null : String(r.source_session_id),
    audio_id: r.audio_id == null ? null : String(r.audio_id),
    audio_name: r.audio_name == null ? null : String(r.audio_name),
    audio_duration_ms: r.audio_duration_ms == null ? null : Number(r.audio_duration_ms),
    transcript_status:
      r.transcript_status === "done" || r.transcript_status === "unavailable" || r.transcript_status === "failed"
        ? r.transcript_status
        : "none",
    transcript_note: String(r.transcript_note ?? ""),
    created_at: Number(r.created_at ?? 0),
    updated_at: Number(r.updated_at ?? 0),
  }));
  const financeImportBatches: BackupFinanceBatch[] = batchRows.map((r) => ({
    id: String(r.id),
    source_name: String(r.source_name ?? "账单.csv"),
    created_at: Number(r.created_at ?? 0),
    status: r.status === "undone" ? "undone" : "active",
    undone_at: r.undone_at == null ? null : Number(r.undone_at),
    records_json: String(r.records_json ?? "[]"),
  }));
  return { taskCenter, briefReports, journalEntries, financeImportBatches };
}

async function classifyJournalAudioOwnership(): Promise<{ exclusiveAudioIds: string[]; sharedAudioIds: string[] }> {
  const db = connection();
  const rows = await db.select<Row[]>(
    "SELECT DISTINCT audio_id FROM journal_entry WHERE audio_id IS NOT NULL AND audio_id != ''",
  );
  const audioIds = rows
    .map((r) => (typeof r.audio_id === "string" ? r.audio_id : ""))
    .filter((id) => /^[0-9a-f]{64}$/.test(id));
  const exclusiveAudioIds: string[] = [];
  const sharedAudioIds: string[] = [];
  for (const audioId of audioIds) {
    const refs = await db.select<{ cnt?: number }[]>(
      "SELECT COUNT(*) AS cnt FROM agent_session WHERE payload LIKE $1",
      [`%${audioId}%`],
    );
    if (Number(refs[0]?.cnt ?? 0) > 0) sharedAudioIds.push(audioId);
    else exclusiveAudioIds.push(audioId);
  }
  return { exclusiveAudioIds, sharedAudioIds };
}

export interface ClearableBusinessSummary {
  schedule: number;
  todo: number;
  txn: number;
  accounts: number;
  tasks: number;
  briefReports: number;
  journalEntries: number;
  financeImportBatches: number;
  exclusiveAudioCount: number;
  sharedAudioCount: number;
}

export async function countClearableBusinessData(): Promise<ClearableBusinessSummary> {
  const db = connection();
  const [sched, todos, txns, accs, tc, briefs, journals, batches, audio] = await Promise.all([
    db.select<{ cnt?: number }[]>("SELECT COUNT(*) AS cnt FROM schedule_event"),
    db.select<{ cnt?: number }[]>("SELECT COUNT(*) AS cnt FROM todo_item"),
    db.select<{ cnt?: number }[]>("SELECT COUNT(*) AS cnt FROM txn"),
    db.select<{ cnt?: number }[]>("SELECT COUNT(*) AS cnt FROM account"),
    db.select<{ payload?: string }[]>("SELECT payload FROM task_center WHERE id=1"),
    db.select<{ cnt?: number }[]>("SELECT COUNT(*) AS cnt FROM brief_report"),
    db.select<{ cnt?: number }[]>("SELECT COUNT(*) AS cnt FROM journal_entry"),
    db.select<{ cnt?: number }[]>("SELECT COUNT(*) AS cnt FROM finance_import_batch"),
    classifyJournalAudioOwnership(),
  ]);
  let tasks = 0;
  if (tc[0]?.payload) {
    try {
      const parsed = JSON.parse(String(tc[0].payload)) as { tasks?: unknown[] };
      if (Array.isArray(parsed.tasks)) tasks = parsed.tasks.length;
    } catch {
      tasks = 0;
    }
  }
  return {
    schedule: Number(sched[0]?.cnt ?? 0),
    todo: Number(todos[0]?.cnt ?? 0),
    txn: Number(txns[0]?.cnt ?? 0),
    accounts: Number(accs[0]?.cnt ?? 0),
    tasks,
    briefReports: Number(briefs[0]?.cnt ?? 0),
    journalEntries: Number(journals[0]?.cnt ?? 0),
    financeImportBatches: Number(batches[0]?.cnt ?? 0),
    exclusiveAudioCount: audio.exclusiveAudioIds.length,
    sharedAudioCount: audio.sharedAudioIds.length,
  };
}

export async function appendRecords(records: { schedule: ScheduleEvent[]; todo: TodoItem[]; txn: Txn[] }): Promise<void> {
  await transaction(async (writer) => {
    for (const e of records.schedule) await upsertSchedule(e, writer);
    for (const e of records.todo) await upsertTodo(e, writer);
    for (const e of records.txn) await upsertTxn(e, writer);
  });
}

/* ---------- 财务 CSV 导入批次与撤销 ---------- */
export interface FinanceImportBatchRecord {
  id: string;
  snapshot: Txn;
}

export interface FinanceImportBatch {
  id: string;
  sourceName: string;
  createdAt: number;
  status: "active" | "undone";
  undoneAt: number | null;
  records: FinanceImportBatchRecord[];
}

export interface FinanceBatchUndoPlan {
  batch: FinanceImportBatch;
  unchanged: Txn[];
  modified: { original: Txn; current: Txn }[];
  alreadyDeleted: Txn[];
}

function sameTxnSnapshot(a: Txn, b: Txn): boolean {
  return (
    a.类型 === b.类型 &&
    Number(a.金额) === Number(b.金额) &&
    a.分类 === b.分类 &&
    a.账户 === b.账户 &&
    a.日期 === b.日期 &&
    a.备注 === b.备注
  );
}

export function planFinanceBatchUndo(batch: FinanceImportBatch, currentTxns: readonly Txn[]): FinanceBatchUndoPlan {
  const byId = new Map(currentTxns.map((t) => [t.id, t]));
  const unchanged: Txn[] = [];
  const modified: { original: Txn; current: Txn }[] = [];
  const alreadyDeleted: Txn[] = [];
  for (const item of batch.records) {
    const current = byId.get(item.id);
    if (!current) alreadyDeleted.push(item.snapshot);
    else if (sameTxnSnapshot(item.snapshot, current)) unchanged.push(current);
    else modified.push({ original: item.snapshot, current });
  }
  return { batch, unchanged, modified, alreadyDeleted };
}

export async function commitFinanceImportBatch(
  txns: Txn[],
  newAccounts: Account[],
  sourceName: string,
): Promise<FinanceImportBatch> {
  if (!txns.length) throw Error("没有可导入的流水记录");
  const batch: FinanceImportBatch = {
    id: crypto.randomUUID(),
    sourceName: (sourceName || "账单.csv").slice(0, 160),
    createdAt: Date.now(),
    status: "active",
    undoneAt: null,
    records: txns.map((t) => ({ id: t.id, snapshot: { ...t } })),
  };
  await transaction(async (writer) => {
    for (const account of newAccounts) await upsertAccount(account, writer);
    for (const txn of txns) await upsertTxn(txn, writer);
    await writer.execute(
      "INSERT INTO finance_import_batch (id, source_name, created_at, status, undone_at, records_json) VALUES ($1,$2,$3,$4,$5,$6)",
      [batch.id, batch.sourceName, batch.createdAt, batch.status, null, JSON.stringify(batch.records)],
    );
  });
  return batch;
}

function mapFinanceBatchRow(r: Row): FinanceImportBatch {
  let records: FinanceImportBatchRecord[] = [];
  try {
    const parsed = JSON.parse(String(r.records_json ?? "[]"));
    if (Array.isArray(parsed)) records = parsed as FinanceImportBatchRecord[];
  } catch {
    records = [];
  }
  return {
    id: String(r.id),
    sourceName: String(r.source_name ?? "账单.csv"),
    createdAt: Number(r.created_at ?? 0),
    status: r.status === "undone" ? "undone" : "active",
    undoneAt: r.undone_at != null ? Number(r.undone_at) : null,
    records,
  };
}

export async function listFinanceImportBatches(options?: {
  limit?: number;
  offset?: number;
  query?: string;
}): Promise<FinanceImportBatch[]> {
  try {
    const db = connection();
    const q = options?.query?.trim() ?? "";
    const like = `%${q.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
    const hasPaging = options?.limit !== undefined || options?.offset !== undefined;
    const limit = Math.max(1, Math.min(options?.limit ?? 1000, 1000));
    const offset = Math.max(0, options?.offset ?? 0);
    let rows: Row[];
    if (q) {
      rows = hasPaging
        ? await db.select<Row[]>(
            "SELECT id,source_name,created_at,status,undone_at,records_json FROM finance_import_batch WHERE source_name LIKE $1 ESCAPE '\\' OR id LIKE $1 ESCAPE '\\' ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3",
            [like, limit, offset],
          )
        : await db.select<Row[]>(
            "SELECT id,source_name,created_at,status,undone_at,records_json FROM finance_import_batch WHERE source_name LIKE $1 ESCAPE '\\' OR id LIKE $1 ESCAPE '\\' ORDER BY created_at DESC, id DESC",
            [like],
          );
    } else {
      rows = hasPaging
        ? await db.select<Row[]>(
            "SELECT id,source_name,created_at,status,undone_at,records_json FROM finance_import_batch ORDER BY created_at DESC, id DESC LIMIT $1 OFFSET $2",
            [limit, offset],
          )
        : await db.select<Row[]>(
            "SELECT id,source_name,created_at,status,undone_at,records_json FROM finance_import_batch ORDER BY created_at DESC, id DESC",
          );
    }
    return rows.map(mapFinanceBatchRow);
  } catch {
    return [];
  }
}

export async function countFinanceImportBatches(query?: string): Promise<number> {
  try {
    const db = connection();
    const q = query?.trim() ?? "";
    const like = `%${q.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
    const rows = q
      ? await db.select<{ cnt?: number }[]>(
          "SELECT COUNT(*) AS cnt FROM finance_import_batch WHERE source_name LIKE $1 ESCAPE '\\' OR id LIKE $1 ESCAPE '\\'",
          [like],
        )
      : await db.select<{ cnt?: number }[]>("SELECT COUNT(*) AS cnt FROM finance_import_batch");
    return Number(rows[0]?.cnt ?? 0);
  } catch {
    return 0;
  }
}

export async function undoFinanceImportBatch(
  batchId: string,
  deleteTxnIds: string[],
  options?: {
    confirmedSnapshots?: Txn[];
    expectedAbsentIds?: string[];
    expectedModifiedSnapshots?: Txn[];
  },
): Promise<void> {
  const db = connection();
  const uniqueIds = [...new Set(deleteTxnIds)];
  const confirmed = new Map(options?.confirmedSnapshots?.map(row=>[row.id,row]));
  const expectedAbsentIds = [...new Set(options?.expectedAbsentIds ?? [])];
  const expectedModified = options?.expectedModifiedSnapshots ?? [];

  // 1. 复核目标批次存在且仍处于 active 状态
  const batchRows = await db.select<Row[]>(
    "SELECT id,source_name,created_at,status,undone_at,records_json FROM finance_import_batch WHERE id=$1",
    [batchId],
  );
  if (!batchRows.length) throw Error("导入批次不存在，请刷新列表后重试");
  const batch = mapFinanceBatchRow(batchRows[0]);
  if (batch.status !== "active") throw Error("该导入批次已撤销，不能重复操作，请刷新列表");

  // 2. 复核待删 ID 全部归属该批次
  const snapshotById = new Map(batch.records.map((item) => [item.id, item.snapshot]));
  for (const id of uniqueIds) {
    if (!snapshotById.has(id)) {
      throw Error("待删除记录不属于该导入批次，已拒绝撤销，请重新预览");
    }
  }

  // 3. 复核待删记录在当前数据库中的最新状态：若在预览后被修改且未获明确确认，拒绝删除
  if (uniqueIds.length) {
    const currentById = new Map<string, Txn>();
    // 分批查询，避免一次导入上千条时超过 SQLite 的参数个数上限。
    for (let offset = 0; offset < uniqueIds.length; offset += 400) {
      const chunk = uniqueIds.slice(offset, offset + 400);
      const placeholders = chunk.map((_, i) => `$${i + 1}`).join(",");
      const currentRows = await db.select<Row[]>(
        `SELECT id,kind,amount,category,account,date,note FROM txn WHERE id IN (${placeholders})`,
        chunk,
      );
      for (const r of currentRows) {
        currentById.set(String(r.id), {
          id: String(r.id),
          类型: (r.kind === "收入" ? "收入" : "支出") as Txn["类型"],
          金额: Number(r.amount),
          分类: String(r.category ?? ""),
          账户: String(r.account ?? ""),
          日期: String(r.date ?? ""),
          备注: String(r.note ?? ""),
        });
      }
    }
    for (const id of uniqueIds) {
      const current = currentById.get(id);
      if (!current) throw Error("部分记录已被删除，请重新预览");
      const snap = confirmed.get(id) ?? snapshotById.get(id)!;
      if (!sameTxnSnapshot(snap, current)) {
        throw Error("部分记录在预览后已被编辑，已拒绝删除，请重新预览确认");
      }
    }
  }

  // 每条记录必须与用户复核时的快照一致，同时校验未选删同批记录状态，任一行发生冲突则整个事务回滚。
  const now = Date.now();
  await transaction(async (writer) => {
    for (const id of uniqueIds) {
      const snap = confirmed.get(id) ?? snapshotById.get(id)!;
      writer.requireOne(
        "DELETE FROM txn WHERE id=$1 AND kind=$2 AND amount=$3 AND category=$4 AND account=$5 AND date=$6 AND note=$7",
        [id, snap.类型, snap.金额, snap.分类, snap.账户, snap.日期, snap.备注],
      );
    }
    // 校验预览时已删除的同批记录在提交瞬间仍不存在（防止撤销删除后被静默遗留）。
    for (const absentId of expectedAbsentIds) {
      if (!snapshotById.has(absentId) || uniqueIds.includes(absentId)) continue;
      writer.requireCount("DELETE FROM txn WHERE id=$1", [absentId], 0);
    }
    // 校验预览时已修改且选择保留的同批记录仍保持预览时的修改态（防止被还原回原快照后静默遗留）。
    for (const mod of expectedModified) {
      if (!snapshotById.has(mod.id) || uniqueIds.includes(mod.id)) continue;
      writer.requireOne(
        "UPDATE txn SET note=note WHERE id=$1 AND kind=$2 AND amount=$3 AND category=$4 AND account=$5 AND date=$6 AND note=$7",
        [mod.id, mod.类型, mod.金额, mod.分类, mod.账户, mod.日期, mod.备注],
      );
    }
    writer.requireOne(
      "UPDATE finance_import_batch SET status='undone', undone_at=$2 WHERE id=$1 AND status='active' AND records_json=$3",
      [batchId, now, batchRows[0].records_json],
    );
  });

  // 5. 复核批次状态。
  const afterBatch = await db.select<Row[]>("SELECT status, undone_at FROM finance_import_batch WHERE id=$1", [batchId]);
  if (!afterBatch.length || afterBatch[0].status !== "undone" || Number(afterBatch[0].undone_at) !== now) {
    throw Error("批次状态已变化，请刷新列表后重新预览");
  }
}

export interface ClearAllResult {
  deletedAudioFiles: number;
  keptSharedAudioFiles: number;
  failedAudioFiles: number;
}

const cleanupPrefix = "pending_journal_delete:";
export async function pendingJournalDeletes() {
  const entries = await connection().select<{ key:string }[]>("SELECT key FROM meta WHERE key GLOB $1",[cleanupPrefix+"*"]);
  return entries
    .filter(x => typeof x?.key === "string" && x.key.startsWith(cleanupPrefix))
    .map(x => x.key.slice(cleanupPrefix.length))
    .filter(id => /^[a-f0-9]{64}$/.test(id));
}
export async function retryJournalDeletes(ids?: string[]) {
  const db = connection();
  let deletedAudioFiles = 0, failedAudioFiles = 0;
  for (const id of ids ?? await pendingJournalDeletes()) {
    let deleted = false;
    try {
      const [row] = await db.select<{refs:number}[]>(
        "SELECT (SELECT COUNT(*) FROM journal_entry WHERE audio_id=$1)+(SELECT COUNT(*) FROM agent_session WHERE payload LIKE $2) AS refs",
        [id,"%"+id+"%"]);
      if (!row) throw Error("无法核验录音引用");
      if (!Number(row.refs) && await invoke<boolean>("agent_file_delete", { id })) deleted = true;
      await db.execute("DELETE FROM meta WHERE key=$1",[cleanupPrefix+id]);
      if (deleted) deletedAudioFiles++;
    } catch {
      if (deleted) {
        // 文件已经成功删除，但清除 pending 标记失败：记入成功数避免重复计入失败误导用户。
        deletedAudioFiles++;
      } else {
        failedAudioFiles++;
      }
    }
  }
  return {deletedAudioFiles, failedAudioFiles};
}

export async function clearAllDb(): Promise<ClearAllResult> {
  const { sharedAudioIds } = await classifyJournalAudioOwnership();
  await transaction(async (writer) => {
    await clearRecords(writer);
    await writer.execute("UPDATE task_center SET revision=revision+1,payload=$1 WHERE id=1", [JSON.stringify({ tasks: [], history: [], seen: {} })]);
    await writer.execute("DELETE FROM finance_import_batch");
    await writer.execute("DELETE FROM brief_report");
    // 在同一事务 DELETE FROM journal_entry 之前登记所有无会话引用的音频，杜绝事务外 TOCTOU 漏清。
    await writer.execute(
      `INSERT OR IGNORE INTO meta(key,value)
       SELECT DISTINCT 'pending_journal_delete:' || j.audio_id, '1'
       FROM journal_entry j
       WHERE j.audio_id IS NOT NULL AND j.audio_id GLOB '[0-9a-f]*' AND length(j.audio_id)=64
         AND NOT EXISTS (SELECT 1 FROM agent_session s WHERE s.payload LIKE '%' || j.audio_id || '%')`,
      [],
    );
    await writer.execute("DELETE FROM journal_entry");
    await writer.execute("INSERT INTO meta (key, value) VALUES ('initialized', 'true') ON CONFLICT(key) DO UPDATE SET value = 'true'");
  });
  replaceCenterSnapshot({tasks:[],history:[],seen:{}});
  // 传 undefined 一并重试历史残留与本次清空新增的全部待删录音文件。
  const {deletedAudioFiles,failedAudioFiles} = await retryJournalDeletes();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("wb-briefings-changed"));
    window.dispatchEvent(new Event("wb-journal-changed"));
  }
  return {
    deletedAudioFiles,
    keptSharedAudioFiles: sharedAudioIds.length,
    failedAudioFiles,
  };
}

/* ---------- Agent 审计日志 ---------- */
export interface AgentAction {
  id: string;
  tool: string;
  level: string;
  args_json: string;
  preview: string;
  undo_payload: string | null;
  status: string;
  created_at: number;
  executed_at: number | null;
  undone_at: number | null;
}

export async function recordAgentAction(a: AgentAction, writer: Writer = connection()): Promise<void> {
  await writer.execute(
    `INSERT INTO agent_action (id, tool, level, args_json, preview, undo_payload, status, created_at, executed_at, undone_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [a.id, a.tool, a.level, a.args_json, a.preview, a.undo_payload, a.status, a.created_at, a.executed_at, a.undone_at],
  );
}

export async function listAgentActions(): Promise<AgentAction[]> {
  const rows = await connection().select<Row[]>("SELECT * FROM agent_action ORDER BY created_at DESC LIMIT 100");
  return rows.map((r) => ({
    id: String(r.id),
    tool: String(r.tool ?? ""),
    level: String(r.level ?? "L2"),
    args_json: String(r.args_json ?? ""),
    preview: String(r.preview ?? ""),
    undo_payload: r.undo_payload != null ? String(r.undo_payload) : null,
    status: String(r.status ?? "executed"),
    created_at: Number(r.created_at ?? 0),
    executed_at: r.executed_at != null ? Number(r.executed_at) : null,
    undone_at: r.undone_at != null ? Number(r.undone_at) : null,
  }));
}

export async function markActionUndone(id: string): Promise<void> {
  const db = connection();
  await db.execute("UPDATE agent_action SET status='undone', undone_at=$2 WHERE id=$1", [id, Date.now()]);
}

/* ---------- LLM 用量账本 ---------- */
/** One snapshot for the totals; the chart reads only 30 local calendar days. */
export async function getUsageDashboard(now = new Date()): Promise<UsageDashboard> {
  const database = connection();
  const window = usageWindow(now);
  const rows = await database.select<Row[]>(`SELECT COUNT(*) AS calls, COALESCE(SUM(token_in),0) AS token_in, COALESCE(SUM(token_out),0) AS token_out,
    COALESCE(SUM(CASE WHEN created_at >= $1 AND created_at < $3 THEN token_in ELSE 0 END),0) AS week_in,
    COALESCE(SUM(CASE WHEN created_at >= $1 AND created_at < $3 THEN token_out ELSE 0 END),0) AS week_out,
    COALESCE(SUM(CASE WHEN created_at >= $1 AND created_at < $3 THEN 1 ELSE 0 END),0) AS week_calls,
    COALESCE(SUM(CASE WHEN created_at >= $2 AND created_at < $3 THEN token_in ELSE 0 END),0) AS month_in,
    COALESCE(SUM(CASE WHEN created_at >= $2 AND created_at < $3 THEN token_out ELSE 0 END),0) AS month_out,
    COALESCE(SUM(CASE WHEN created_at >= $2 AND created_at < $3 THEN 1 ELSE 0 END),0) AS month_calls
    FROM llm_usage WHERE created_at < $3`, [window.weekStart, window.monthStart, window.end]);
  const r = rows[0] ?? {};
  const total: UsageTotal = { calls: Number(r.calls ?? 0), token_in: Number(r.token_in ?? 0), token_out: Number(r.token_out ?? 0) };
  const days = await database.select<UsageDay[]>(`SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch', 'localtime') AS day,
    COUNT(*) AS calls, SUM(token_in) AS token_in, SUM(token_out) AS token_out FROM llm_usage
    WHERE created_at >= $1 AND created_at < $2 GROUP BY day ORDER BY day`, [window.monthStart, window.end]);
  return { total, week: { calls: Number(r.week_calls ?? 0), token_in: Number(r.week_in ?? 0), token_out: Number(r.week_out ?? 0) },
    month: { calls: Number(r.month_calls ?? 0), token_in: Number(r.month_in ?? 0), token_out: Number(r.month_out ?? 0) }, days: fillUsageDays(days, window.today) };
}

const usageDateRange = "created_at >= $1 AND created_at < $2";
const usageModelKey = "(CASE WHEN model LIKE 'grok-cursor/%' THEN 'grok/' || substr(model, 13) ELSE model END)";
const usageProviderKey = `(CASE
  WHEN model LIKE 'kimi/%' THEN 'kimi' WHEN model LIKE 'glm/%' THEN 'glm'
  WHEN model LIKE 'qwen/%' THEN 'qwen' WHEN model LIKE 'custom/%' THEN 'custom'
  WHEN model LIKE 'codex/%' THEN 'codex' WHEN model LIKE 'grok/%' OR model LIKE 'grok-cursor/%' THEN 'grok'
  WHEN model LIKE 'openai/%' THEN 'openai' WHEN model LIKE 'xai/%' THEN 'xai' WHEN model LIKE 'gemini/%' THEN 'gemini'
  ELSE 'deepseek' END)`;
const usageMatching = `${usageDateRange} AND ($3 = '' OR ${usageProviderKey} = $3) AND ($4 = '' OR ${usageModelKey} = $4)`;

export async function getLedgerApiTotals() {
  const bounds = usageBounds({ ...usageRange(API_CARD_DAYS), provider: "", model: "" });
  return connection().select<(UsageTotal & { provider: LedgerApiProvider })[]>(`SELECT ${usageProviderKey} AS provider,
    COUNT(*) AS calls, SUM(token_in) AS token_in, SUM(token_out) AS token_out FROM llm_usage
    WHERE ${usageDateRange} AND ${usageProviderKey} IN ($3, $4) GROUP BY 1`, [...bounds, ...ledgerApiProviders]);
}

function selectUsageEntries(database: Database, args: (number | string)[], limit: number, offset: number) {
  return database.select<UsageEntry[]>(`SELECT id, model, profile, token_in, token_out, latency_ms, created_at
    FROM llm_usage WHERE ${usageMatching} ORDER BY created_at DESC, id DESC LIMIT $5 OFFSET $6`,
  [...args, limit, offset]);
}

export async function getUsageEntryPage(filter: UsageFilter, page: number) {
  return selectUsageEntries(connection(), [...usageBounds(filter), filter.provider, filter.model],
    USAGE_PAGE_SIZE, page * USAGE_PAGE_SIZE);
}

/** Read the existing Rust ledger, with only a small detail preview. */
export async function getUsageCenterReport(filter: UsageFilter) {
  const database = connection();
  const bounds = usageBounds(filter);
  const args = [...bounds, filter.provider, filter.model];
  const [catalog, grouped, entries] = await Promise.all([
    database.select<{ model: string }[]>(`SELECT DISTINCT ${usageModelKey} AS model FROM llm_usage WHERE ${usageDateRange} ORDER BY model`, bounds),
    database.select<(UsageDay & { model: string })[]>(`SELECT ${usageModelKey} AS model,
      strftime('%Y-%m-%d', created_at / 1000, 'unixepoch', 'localtime') AS day,
      COUNT(*) AS calls, SUM(token_in) AS token_in, SUM(token_out) AS token_out
      FROM llm_usage WHERE ${usageMatching} GROUP BY 1, day`, args),
    selectUsageEntries(database, args, USAGE_PREVIEW_SIZE, 0),
  ]);
  const totals: UsageTotal = { calls: 0, token_in: 0, token_out: 0 };
  const byDay = new Map<string, UsageDay>();
  const byModel = new Map<string, UsageTotal & { model: string; provider: string }>();
  const add = (target: UsageTotal, row: UsageTotal) => {
    target.calls += row.calls;
    target.token_in += row.token_in;
    target.token_out += row.token_out;
  };
  for (const row of grouped) {
    const day = byDay.get(row.day) ?? { day: row.day, calls: 0, token_in: 0, token_out: 0 };
    const model = byModel.get(row.model) ?? { model: row.model, provider: usageIdentity(row.model).provider, calls: 0, token_in: 0, token_out: 0 };
    add(day, row);
    add(model, row);
    add(totals, row);
    byDay.set(row.day, day);
    byModel.set(row.model, model);
  }
  return {
    catalog: catalog.map(row => row.model),
    totals,
    models: [...byModel.values()].sort((a, b) => totalTokens(b) - totalTokens(a)),
    days: fillCenterDays([...byDay.values()], filter.from, filter.to),
    entries,
  };
}

/* ---------- 语义记忆 ---------- */
export async function readAgentProfile(): Promise<string | null> {
  const rows = await connection().select<{ value: string }[]>("SELECT value FROM meta WHERE key=$1", ["agent_profile"]);
  return rows[0]?.value ?? null;
}
export async function writeAgentProfile(value: string): Promise<void> {
  await connection().execute("INSERT INTO meta(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=$2", ["agent_profile", value]);
  window.dispatchEvent(new Event("wb-agent-profile-changed"));
}
export type MemoryScope = AgentMode | "legacy";
export type MemoryOrigin = "manual" | "session" | "derived";
export const MEMORY_CATEGORIES = ["通用", "偏好", "习惯", "工作", "生活"] as const;
export const MEMORY_PAGE_SIZE = 25;

function memoryChanged(scope: MemoryScope) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("wb-agent-memory-changed", { detail: scope }));
  }
}

export interface MemoryRow {
  id: string;
  content: string;
  created_at: number;
  scope?: MemoryScope;
  source_session_id?: string | null;
  category?: string;
  origin?: MemoryOrigin;
  share_remote?: number;
  share_meta?: string | null;
}

export interface MemoryPageFilter {
  scope: MemoryScope;
  query?: string;
  category?: string;
  origin?: "" | MemoryOrigin;
  shareState?: "" | "local" | "remote" | "sensitive";
  /** 与界面标签相同的当前目标/权限版本校验；不传时退回原始 share_remote 标记。 */
  isShareValid?: (row: MemoryRow) => boolean;
  page?: number;
  pageSize?: number;
}

export interface MemoryPageResult {
  items: MemoryRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

function normalizeMemoryCategory(value?: string): string {
  const clean = (value ?? "").trim().slice(0, 20);
  return clean || "通用";
}

function memoryRows(rows: Row[]): MemoryRow[] {
  return rows.map((r) => ({
    id: String(r.id),
    content: String(r.content ?? ""),
    created_at: Number(r.created_at ?? 0),
    ...(r.scope !== undefined ? { scope: String(r.scope) as MemoryScope } : {}),
    ...(r.source_session_id !== undefined ? { source_session_id: r.source_session_id == null ? null : String(r.source_session_id) } : {}),
    ...(r.category !== undefined ? { category: String(r.category || "通用") } : {}),
    ...(r.origin !== undefined ? { origin: (String(r.origin || "manual") as MemoryOrigin) } : {}),
    ...(r.share_remote !== undefined ? { share_remote: Number(r.share_remote ?? 0) } : {}),
    ...(r.share_meta !== undefined ? { share_meta: r.share_meta == null ? null : String(r.share_meta) } : {}),
  }));
}

let memoryColumnsCache: Set<string> | null = null;
async function hasExtendedMemoryColumns(): Promise<boolean> {
  try {
    const cols = await connection().select<{ name: string }[]>("PRAGMA table_info(memory)");
    memoryColumnsCache = new Set(cols.map((c) => c.name));
    return memoryColumnsCache.has("share_remote") && memoryColumnsCache.has("category") && memoryColumnsCache.has("origin");
  } catch {
    return false;
  }
}

export async function editMemory(
  id: string,
  content: string,
  scope: MemoryScope,
  extra?: { category?: string },
): Promise<void> {
  if (!content.trim() || content.length > 2000) throw Error("记忆需为 1–2000 字");
  const extended = await hasExtendedMemoryColumns();
  const result = extended
    ? await connection().execute(
        extra?.category !== undefined
          ? "UPDATE memory SET content=$2, category=$4, share_remote=0, share_meta=NULL WHERE id=$1 AND scope=$3"
          : "UPDATE memory SET content=$2, share_remote=0, share_meta=NULL WHERE id=$1 AND scope=$3",
        extra?.category !== undefined
          ? [id, content.trim(), scope, normalizeMemoryCategory(extra.category)]
          : [id, content.trim(), scope],
      )
    : await connection().execute("UPDATE memory SET content=$2 WHERE id=$1 AND scope=$3", [id, content.trim(), scope]);
  if (!result.rowsAffected) throw Error("当前范围中找不到该记忆");
  memoryChanged(scope);
}

export async function setMemoryRemoteShare(
  id: string,
  scope: MemoryScope,
  enabled: boolean,
  shareMetaJson: string | null,
): Promise<void> {
  if (!(await hasExtendedMemoryColumns())) throw Error("记忆存储尚未升级，无法设置共享状态");
  const existing = await connection().select<Row[]>("SELECT content FROM memory WHERE id=$1 AND scope=$2", [id, scope]);
  if (!existing.length) throw Error("当前范围中找不到该记忆");
  if (enabled) {
    if (isSensitiveMemoryText(String(existing[0].content ?? ""))) {
      throw Error("该记忆包含疑似密钥、密码或证件号，仅限本机使用，禁止远程共享");
    }
    if (!shareMetaJson) throw Error("缺少模型与授权版本绑定信息");
  }
  const result = await connection().execute(
    "UPDATE memory SET share_remote=$3, share_meta=$4 WHERE id=$1 AND scope=$2",
    [id, scope, enabled ? 1 : 0, enabled ? shareMetaJson : null],
  );
  if (!result.rowsAffected) throw Error("当前范围中找不到该记忆");
  memoryChanged(scope);
}

export async function revokeAllMemoryRemoteShares(): Promise<void> {
  if (!(await hasExtendedMemoryColumns())) return;
  await connection().execute("UPDATE memory SET share_remote=0, share_meta=NULL WHERE share_remote<>0");
  memoryChanged("chat");
  memoryChanged("work");
  memoryChanged("legacy");
}

export async function deleteMemory(id: string, scope: MemoryScope): Promise<void> {
  const result = await connection().execute("DELETE FROM memory WHERE id=$1 AND scope=$2", [id, scope]);
  if (!result.rowsAffected) throw Error("当前范围中找不到该记忆");
  memoryChanged(scope);
}

export async function saveMemory(
  content: string,
  mode: AgentMode,
  sessionId?: string,
  extra?: { category?: string; origin?: MemoryOrigin },
): Promise<string> {
  if (!content.trim() || content.length > 2000) throw Error("记忆需为 1–2000 字");
  const id = crypto.randomUUID();
  const db = connection();
  if (await hasExtendedMemoryColumns()) {
    const origin: MemoryOrigin = extra?.origin ?? (sessionId ? "session" : "manual");
    const category = normalizeMemoryCategory(extra?.category);
    await db.execute(
      "INSERT INTO memory (id, content, created_at, scope, source_session_id, category, origin, share_remote, share_meta) VALUES ($1,$2,$3,$4,$5,$6,$7,0,NULL)",
      [id, content.trim(), Date.now(), mode, sessionId ?? null, category, origin],
    );
  } else {
    await db.execute("INSERT INTO memory (id, content, created_at, scope, source_session_id) VALUES ($1,$2,$3,$4,$5)", [id, content.trim(), Date.now(), mode, sessionId ?? null]);
  }
  memoryChanged(mode);
  return id;
}

export async function listMemory(scope: MemoryScope, options?: { limit?: number; offset?: number }): Promise<MemoryRow[]> {
  const extended = await hasExtendedMemoryColumns();
  const cols = extended
    ? "id,content,created_at,scope,source_session_id,category,origin,share_remote,share_meta"
    : "id,content,created_at";
  const limit = Math.max(1, Math.min(options?.limit ?? 100, 500));
  const offset = Math.max(0, options?.offset ?? 0);
  return memoryRows(await connection().select<Row[]>(
    `SELECT ${cols} FROM memory WHERE scope=$1 ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`,
    [scope, limit, offset],
  ));
}

export async function listMemoryPage(filter: MemoryPageFilter): Promise<MemoryPageResult> {
  const extended = await hasExtendedMemoryColumns();
  const cols = extended
    ? "id,content,created_at,scope,source_session_id,category,origin,share_remote,share_meta"
    : "id,content,created_at,scope,source_session_id";
  const all = memoryRows(
    await connection().select<Row[]>(
      `SELECT ${cols} FROM memory WHERE scope=$1 ORDER BY created_at DESC, id DESC`,
      [filter.scope],
    ),
  );
  const terms = (filter.query ?? "").normalize("NFKC").trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const filtered = all.filter((row) => {
    if (filter.category && filter.category !== "全部" && (row.category ?? "通用") !== filter.category) return false;
    const origin: MemoryOrigin = row.origin ?? (row.source_session_id ? "session" : "manual");
    if (filter.origin && origin !== filter.origin) return false;
    const sensitive = isSensitiveMemoryText(row.content);
    const sharedValid = !!row.share_remote && !sensitive && (filter.isShareValid ? filter.isShareValid(row) : true);
    if (filter.shareState === "sensitive" && !sensitive) return false;
    if (filter.shareState === "remote" && !sharedValid) return false;
    if (filter.shareState === "local" && sharedValid) return false;
    if (terms.length) {
      const hay = `${row.content} ${row.category ?? ""}`.normalize("NFKC").toLowerCase();
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    return true;
  });
  const pageSize = Math.max(1, Math.min(filter.pageSize ?? MEMORY_PAGE_SIZE, 100));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(filter.page ?? 1, totalPages));
  const start = (page - 1) * pageSize;
  return {
    items: filtered.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    totalPages,
  };
}

export async function listSessionMemoriesByIds(sessionIds: string[]): Promise<MemoryRow[]> {
  const unique = [...new Set(sessionIds.filter(Boolean))];
  if (!unique.length) return [];
  const extended = await hasExtendedMemoryColumns();
  const cols = extended
    ? "id,content,created_at,scope,source_session_id,category,origin,share_remote,share_meta"
    : "id,content,created_at,scope,source_session_id";
  const placeholders = unique.map((_, idx) => `$${idx + 1}`).join(",");
  return memoryRows(
    await connection().select<Row[]>(
      `SELECT ${cols} FROM memory WHERE source_session_id IN (${placeholders}) ORDER BY created_at DESC, id DESC`,
      unique,
    ),
  );
}

export async function listSessionMemory(mode: AgentMode, sessionId: string, includeManual: boolean): Promise<MemoryRow[]> {
  const extended = await hasExtendedMemoryColumns();
  const cols = extended
    ? "id,content,created_at,scope,source_session_id,category,origin,share_remote,share_meta"
    : "id,content,created_at";
  return memoryRows(await connection().select<Row[]>(
    `SELECT ${cols} FROM memory WHERE scope=$1 AND (source_session_id=$2 OR ($3 AND source_session_id IS NULL)) ORDER BY created_at DESC, id DESC`,
    [mode, sessionId, includeManual ? 1 : 0],
  ));
}

/* ---------- 复盘报告 ---------- */
export interface Report {
  id: string;
  type: "week" | "month";
  title: string;
  content: string;
  created_at: number;
}

export async function saveReport(r: Omit<Report, "id">): Promise<Report> {
  const db = connection();
  const id = crypto.randomUUID();
  await db.execute("INSERT INTO report (id, type, title, content, created_at) VALUES ($1,$2,$3,$4,$5)",
    [id, r.type, r.title, r.content, r.created_at]);
  return { ...r, id };
}

export async function listReports(): Promise<Report[]> {
  const rows = await connection().select<Row[]>("SELECT * FROM report ORDER BY created_at DESC, id ASC");
  return rows.map((r) => ({ id: String(r.id), type: (r.type as Report["type"]) || "week", title: String(r.title ?? ""), content: String(r.content ?? ""), created_at: Number(r.created_at ?? 0) }));
}

export async function updateReport(id: string, fields: Pick<Report, "title" | "content">): Promise<void> {
  const result = await connection().execute("UPDATE report SET title=$2, content=$3 WHERE id=$1",
    [id, fields.title, fields.content]);
  if (result.rowsAffected === 0) throw Error("这份报告已不存在");
}

export async function deleteReport(id: string): Promise<void> {
  const db = connection();
  await db.execute("DELETE FROM report WHERE id=$1", [id]);
}

/** Commit only changed rows and their audit metadata on the same SQL connection. */
export async function commitStateChange(previous: AppState, next: AppState, action?: AgentAction, undoneId?: string): Promise<void> {
  await transaction(async writer => {
    for (const kind of ["schedule", "todo", "txn"] as const) {
      const before = new Map(previous[kind].map(item => [item.id, item]));
      const after = new Set(next[kind].map(item => item.id));
      for (const item of previous[kind]) if (!after.has(item.id)) {
        if (kind === "schedule") await deleteSchedule(item.id, writer);
        else if (kind === "todo") await deleteTodo(item.id, writer);
        else await deleteTxn(item.id, writer);
      }
      for (const item of next[kind]) if (JSON.stringify(before.get(item.id)) !== JSON.stringify(item)) {
        if (kind === "schedule") await upsertSchedule(item as ScheduleEvent, writer);
        else if (kind === "todo") await upsertTodo(item as TodoItem, writer);
        else await upsertTxn(item as Txn, writer);
      }
    }
    if (previous.settings !== next.settings) await writeSettings(next.settings, writer);
    if (action) await recordAgentAction(action, writer);
    if (undoneId) await writer.execute("UPDATE agent_action SET status='undone', undone_at=$2 WHERE id=$1", [undoneId, Date.now()]);
  });
}

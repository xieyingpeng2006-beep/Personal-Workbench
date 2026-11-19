import { API_CARD_DAYS, fillCenterDays, ledgerApiProviders, totalTokens, usageBounds, usageIdentity, usageRange, USAGE_PAGE_SIZE, USAGE_PREVIEW_SIZE, type LedgerApiProvider, type UsageEntry, type UsageFilter } from "./usageCenter";
import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import type { AgentSession, AgentSessionSummary } from "./agentConversation";
import type { AgentMode } from "./agentWork";
import { fillUsageDays, usageWindow, type UsageDashboard, type UsageDay, type UsageTotal } from "./agentUsage";
import type { ScheduleEvent, TodoItem, Txn, Account, Settings, AppState, AttachmentMeta } from "./types";

const workbenchDb = "sqlite:workbench.db";
// Tauri preloads the pool before mounting the WebView. A JS wrapper can be
// recreated after a module refresh without reconnecting or replacing the pool.
const connection = () => Database.get(workbenchDb);
const hotData = import.meta.hot?.data;
const startup = (hotData?.sqliteStartup as { ready: boolean } | undefined) ?? { ready: false };
if (hotData) hotData.sqliteStartup = startup;

type Writer = Pick<Database, "execute">;
type Statement = { query: string; values: unknown[] };

export async function loadAgentSessions(): Promise<AgentSessionSummary[]> {
  return connection().select<AgentSessionSummary[]>("SELECT id,mode,title,updated_at AS updated,CASE WHEN json_valid(payload) THEN COALESCE(json_extract(payload,'$.pinned'),0) ELSE 0 END AS pinned,CASE WHEN json_valid(payload) THEN json_extract(payload,'$.surface') END AS surface,CASE WHEN json_valid(payload) THEN json_extract(payload,'$.origin') END AS origin FROM agent_session ORDER BY updated_at DESC");
}
export async function loadAgentSession(id: string): Promise<AgentSession> {
    const rows = await connection().select<{ payload: string }[]>("SELECT payload FROM agent_session WHERE id=$1", [id]);
    if (!rows.length) throw Error("会话不存在");
    const value = JSON.parse(rows[0].payload) as AgentSession;
    if (!value || typeof value.id !== "string" || !["chat", "work"].includes(value.mode) || !Array.isArray(value.chat) || !Array.isArray(value.history) || !Array.isArray(value.plan) || !Array.isArray(value.artifacts)) throw Error("会话数据损坏，原记录已保留");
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
export async function deleteAgentSessions(ids: string[]): Promise<void> {
  await transaction(async writer => {
    for (const id of [...new Set(ids)]) await writer.execute("DELETE FROM agent_session WHERE id=$1", [id]);
  });
}

async function transaction(work: (writer: Writer) => Promise<void>): Promise<void> {
  const statements: Statement[] = [];
  const writer: Writer = {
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
    `INSERT INTO todo_item (id, title, priority, due_date, status, note, parent_id, focus, attachments)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT(id) DO UPDATE SET title=$2, priority=$3, due_date=$4, status=$5, note=$6, parent_id=$7, focus=$8, attachments=$9`,
    [e.id, e.标题, e.优先级, e.截止日期, e.状态, e.备注, e.parent_id, e.focus ? 1 : 0, JSON.stringify(e.attachments ?? [])],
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

export async function bulkWrite(state: AppState): Promise<void> {
  await transaction(async (writer) => {
    await clearRecords(writer);
    for (const e of state.schedule) await upsertSchedule(e, writer);
    for (const e of state.todo) await upsertTodo(e, writer);
    for (const e of state.txn) await upsertTxn(e, writer);
    for (const a of state.accounts) await upsertAccount(a, writer);
    await writeSettings(state.settings, writer);
  });
}

export async function appendRecords(records: { schedule: ScheduleEvent[]; todo: TodoItem[]; txn: Txn[] }): Promise<void> {
  await transaction(async (writer) => {
    for (const e of records.schedule) await upsertSchedule(e, writer);
    for (const e of records.todo) await upsertTodo(e, writer);
    for (const e of records.txn) await upsertTxn(e, writer);
  });
}

export async function clearAllDb(): Promise<void> {
  await transaction(async (writer) => {
    await clearRecords(writer);
    await writer.execute("INSERT INTO meta (key, value) VALUES ('initialized', 'true') ON CONFLICT(key) DO UPDATE SET value = 'true'");
  });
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

function memoryChanged(scope: MemoryScope) {
  window.dispatchEvent(new CustomEvent("wb-agent-memory-changed", { detail: scope }));
}

export async function editMemory(id: string, content: string, scope: MemoryScope): Promise<void> {
  if (!content.trim() || content.length > 2000) throw Error("记忆需为 1–2000 字");
  const result = await connection().execute("UPDATE memory SET content=$2 WHERE id=$1 AND scope=$3", [id, content.trim(), scope]);
  if (!result.rowsAffected) throw Error("当前范围中找不到该记忆");
  memoryChanged(scope);
}
export async function deleteMemory(id: string, scope: MemoryScope): Promise<void> {
  const result = await connection().execute("DELETE FROM memory WHERE id=$1 AND scope=$2", [id, scope]);
  if (!result.rowsAffected) throw Error("当前范围中找不到该记忆");
  memoryChanged(scope);
}
export async function saveMemory(content: string, mode: AgentMode, sessionId?: string): Promise<void> {
  if (!content.trim() || content.length > 2000) throw Error("记忆需为 1–2000 字");
  const db = connection();
  await db.execute("INSERT INTO memory (id, content, created_at, scope, source_session_id) VALUES ($1,$2,$3,$4,$5)", [crypto.randomUUID(), content.trim(), Date.now(), mode, sessionId ?? null]);
  memoryChanged(mode);
}

type MemoryRow = { id: string; content: string; created_at: number };
function memoryRows(rows: Row[]): MemoryRow[] {
  return rows.map((r) => ({ id: String(r.id), content: String(r.content ?? ""), created_at: Number(r.created_at ?? 0) }));
}

export async function listMemory(scope: MemoryScope): Promise<MemoryRow[]> {
  return memoryRows(await connection().select<Row[]>(
    "SELECT id,content,created_at FROM memory WHERE scope=$1 ORDER BY created_at DESC LIMIT 100", [scope],
  ));
}

export async function listSessionMemory(mode: AgentMode, sessionId: string, includeManual: boolean): Promise<MemoryRow[]> {
  return memoryRows(await connection().select<Row[]>(
    "SELECT id,content,created_at FROM memory WHERE scope=$1 AND (source_session_id=$2 OR ($3 AND source_session_id IS NULL)) ORDER BY created_at DESC LIMIT 100",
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

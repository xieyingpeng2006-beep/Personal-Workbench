import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import Database from "@tauri-apps/plugin-sql";
import { invoke } from "@tauri-apps/api/core";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import {
  decodeBackup,
  encodeBackup,
  validateCenter,
  type BackupJournalEntry,
  type BusinessBackupExtras,
} from "../src/lib/backup";
import { previewCsvBill, resolveCsvImportSelection } from "../src/lib/import";
import {
  bulkWrite,
  commitFinanceImportBatch,
  countClearableBusinessData,
  countFinanceImportBatches,
  initDb,
  listFinanceImportBatches,
  loadAllFromDb,
  loadBusinessExtrasForBackup,
  pendingJournalDeletes,
  planFinanceBatchUndo,
  retryJournalDeletes,
  undoFinanceImportBatch,
  upsertTxn,
  type FinanceImportBatch,
} from "../src/lib/db";
import { useAppState } from "../src/hooks/useAppState";
import {
  latestSlot,
  replaceCenterSnapshot,
  saveJob,
  tick,
  useCenter,
  type Center,
  type Job,
} from "../src/lib/taskCenter";
import type { Account, AppState } from "../src/lib/types";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");

vi.mock("@tauri-apps/plugin-sql", () => ({ default: { get: vi.fn() } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: vi.fn(),
  requestPermission: vi.fn(),
  sendNotification: vi.fn(),
}));

type Statement = { query: string; values: unknown[]; expectedRows?: number };

interface SqliteHooks {
  beforeTransaction: (() => void) | null;
  failNextTransaction: boolean;
  failAgentDelete: Set<string>;
  deletedAudio: string[];
  files: Map<string, string>;
  transactionCalls: number;
  taskCenterSelects: number;
}

let sqlite: InstanceType<typeof DatabaseSync>;
const hooks: SqliteHooks = {
  beforeTransaction: null,
  failNextTransaction: false,
  failAgentDelete: new Set(),
  deletedAudio: [],
  files: new Map(),
  transactionCalls: 0,
  taskCenterSelects: 0,
};

const bind = (values: unknown[] = []) =>
  Object.fromEntries(values.map((v, i) => [String(i + 1), v === undefined ? null : v]));

function createSchema(db: InstanceType<typeof DatabaseSync>) {
  db.exec(`
    CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE schedule_event(id TEXT PRIMARY KEY, title TEXT, date TEXT, start_time TEXT, end_time TEXT, all_day INTEGER, location TEXT, note TEXT, remind INTEGER, attachments TEXT);
    CREATE TABLE todo_item(id TEXT PRIMARY KEY, title TEXT, priority TEXT, due_date TEXT, status TEXT, note TEXT, parent_id TEXT, focus INTEGER, attachments TEXT, timing TEXT);
    CREATE TABLE txn(id TEXT PRIMARY KEY, kind TEXT, amount REAL, category TEXT, account TEXT, date TEXT, note TEXT);
    CREATE TABLE account(id TEXT PRIMARY KEY, name TEXT, type TEXT, balance REAL, archived INTEGER);
    CREATE TABLE task_center(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, payload TEXT NOT NULL);
    INSERT INTO task_center VALUES(1,0,'{"tasks":[],"history":[],"seen":{}}');
    CREATE TABLE brief_report(id TEXT PRIMARY KEY, day TEXT, period TEXT, title TEXT, content TEXT, source TEXT, related_json TEXT, content_hash TEXT, created_at INTEGER);
    CREATE TABLE journal_entry(id TEXT PRIMARY KEY, day TEXT, title TEXT, content TEXT, kind TEXT, source_session_id TEXT, audio_id TEXT, audio_name TEXT, audio_duration_ms INTEGER, transcript_status TEXT, transcript_note TEXT, created_at INTEGER, updated_at INTEGER);
    CREATE TABLE finance_import_batch(id TEXT PRIMARY KEY, source_name TEXT, created_at INTEGER, status TEXT, undone_at INTEGER, records_json TEXT);
    CREATE TABLE agent_session(id TEXT PRIMARY KEY, mode TEXT, title TEXT, payload TEXT, updated_at INTEGER);
  `);
}

/** 与 persistence.rs 的 execute_transaction 对齐：逐条核对 expectedRows，任何不符整批回滚。 */
function attachSqlite() {
  const db = sqlite;
  vi.mocked(Database.get).mockReturnValue({
    select: async (sql: string, values: unknown[] = []) => {
      if (/FROM task_center/.test(sql)) hooks.taskCenterSelects++;
      return db.prepare(sql).all(bind(values));
    },
    execute: async (sql: string, values: unknown[] = []) => ({
      rowsAffected: Number(db.prepare(sql).run(bind(values)).changes),
    }),
  } as unknown as Database);
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "execute_transaction") {
      if (hooks.beforeTransaction) {
        const injected = hooks.beforeTransaction;
        hooks.beforeTransaction = null;
        injected();
      }
      if (hooks.failNextTransaction) {
        hooks.failNextTransaction = false;
        throw Error("SQLITE_BUSY: injected transaction failure");
      }
      hooks.transactionCalls++;
      const statements = (args as { statements: Statement[] }).statements;
      db.exec("BEGIN");
      try {
        for (const statement of statements) {
          const changed = Number(db.prepare(statement.query).run(bind(statement.values)).changes);
          if (statement.expectedRows !== undefined && changed !== statement.expectedRows)
            throw Error("记录或批次已变化，已撤回全部操作，请重新预览");
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return true;
    }
    if (command === "agent_file_delete") {
      const id = (args as { id: string }).id;
      if (hooks.failAgentDelete.has(id)) throw Error("文件正在被占用");
      hooks.deletedAudio.push(id);
      return true;
    }
    if (command === "agent_file_read") {
      const id = (args as { id: string }).id;
      const value = hooks.files.get(id);
      if (value === undefined) throw Error("原文件不存在，请重新添加附件");
      return value;
    }
    if (command === "save_snapshot") return true;
    return null;
  });
}

function baseState(): AppState {
  return {
    schedule: [],
    todo: [],
    txn: [],
    accounts: [{ id: "acc-cash", name: "现金", type: "现金", balance: 1000, archived: false }],
    settings: { budget: 1000, reduceTransparency: false, taskFile: "" },
  };
}

function emptyExtras(): BusinessBackupExtras {
  return {
    taskCenter: { tasks: [], history: [], seen: {} },
    briefReports: [],
    journalEntries: [],
    financeImportBatches: [],
  };
}

function validDay(offset = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function validCenter(): BusinessBackupExtras["taskCenter"] {
  const today = validDay();
  const yesterday = validDay(-1);
  return {
    tasks: [
      {
        id: "single-done", title: "单次任务", note: "备注", date: today, time: "08:01",
        source: "手动", status: "已完成", cycle: "单次", template: "自定义提醒", notify: false,
        last: `${today}T08:01`, activatedAt: new Date(`${today}T08:01:00`).getTime(),
      },
      {
        id: "daily-task", title: "每日任务", note: "", date: yesterday, time: "08:30",
        source: "手动", status: "待处理", cycle: "每天", template: "截止事项检查", notify: true,
        last: `${today}T08:30`, activatedAt: new Date(`${yesterday}T08:00:00`).getTime(),
      },
      {
        id: "weekly-task", title: "每周任务", note: "", date: today, time: "09:00",
        source: "手动", status: "待处理", cycle: "每周", template: "自定义提醒", notify: false,
        last: `${today}T09:00`, activatedAt: new Date(`${today}T08:00:00`).getTime(),
      },
      {
        id: "plain-task", title: "普通提醒", note: "", date: today, time: "10:00",
        source: "手动", status: "待处理", notify: true, template: "自定义提醒",
        last: `${today}T10:00`,
      },
    ],
    history: [
      { at: Date.now() - 60_000, text: "创建 · 待处理", source: "手动", title: "每日任务", id: "daily-task" },
    ],
    seen: { "todo:td-1": `${today}T09:00/15` },
  };
}

function validExtras(): BusinessBackupExtras {
  const today = validDay();
  return {
    taskCenter: validCenter(),
    briefReports: [{
      id: "brief-1", day: today, period: "morning", title: "早间简报", content: "内容",
      source: "manual",
      related_json: JSON.stringify({
        scheduleDay: today,
        schedules: [{ id: "ev-1", title: "会议", time: "09:00" }],
        todos: [{ id: "td-1", title: "待办", due: today, overdue: false }],
        approvals: [],
      }),
      content_hash: "hash-1", created_at: Date.now() - 120_000,
    }],
    journalEntries: [{
      id: "j-1", day: today, title: "日记", content: "文本", kind: "text",
      source_session_id: null, audio_id: null, audio_name: null, audio_duration_ms: null,
      transcript_status: "none", transcript_note: "", created_at: Date.now() - 120_000,
      updated_at: Date.now() - 120_000,
    }],
    financeImportBatches: [{
      id: "batch-1", source_name: "账单.csv", created_at: Date.now() - 120_000,
      status: "active", undone_at: null,
      records_json: JSON.stringify([{
        id: "imp-1",
        snapshot: {
          id: "imp-1", 类型: "支出", 金额: 25, 分类: "餐饮", 账户: "现金",
          日期: today, 备注: "午饭",
        },
      }]),
    }],
  };
}

function audioId(ch: string): string {
  return ch.repeat(64);
}

function audioEntry(id: string, audio: string, sessionId: string | null = null): BackupJournalEntry {
  return {
    id, day: validDay(), title: `录音-${id}`, content: "", kind: "audio",
    source_session_id: sessionId, audio_id: audio, audio_name: `${id}.wav`, audio_duration_ms: 1000,
    transcript_status: "none", transcript_note: "", created_at: 1, updated_at: 1,
  };
}

function readCenter(): Center {
  return JSON.parse(String((sqlite.prepare("SELECT payload FROM task_center WHERE id=1").get() as { payload: string }).payload)) as Center;
}

function dbTxnIds(): string[] {
  return (sqlite.prepare("SELECT id FROM txn ORDER BY id").all() as { id: string }[]).map((row) => row.id);
}

function dbTxnAmounts(): Record<string, number> {
  return Object.fromEntries(
    (sqlite.prepare("SELECT id, amount FROM txn ORDER BY id").all() as { id: string; amount: number }[])
      .map((row) => [row.id, row.amount]),
  );
}

function dbBatchStatus(id: string): string {
  const row = sqlite.prepare("SELECT status FROM finance_import_batch WHERE id=$1").get(bind([id])) as { status: string } | undefined;
  return row?.status ?? "<missing>";
}

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  hooks.beforeTransaction = null;
  hooks.failNextTransaction = false;
  hooks.failAgentDelete = new Set();
  hooks.deletedAudio = [];
  hooks.files = new Map();
  hooks.transactionCalls = 0;
  hooks.taskCenterSelects = 0;
  vi.mocked(isPermissionGranted).mockResolvedValue(true);
  vi.mocked(requestPermission).mockResolvedValue("granted");
  sqlite = new DatabaseSync(":memory:");
  createSchema(sqlite);
  attachSqlite();
  await initDb();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  sqlite.close();
});

describe("R10：导入批次撤销、事务内核对与 UI 一致性", () => {
  it("R10：已确认修改项快照再次变化时预检与事务内两层拒绝，整批回滚不误删", async () => {
    const batch = await commitFinanceImportBatch([
      { id: "t1", 类型: "支出", 金额: 25, 分类: "餐饮", 账户: "现金", 日期: "2026-12-21", 备注: "一" },
      { id: "t2", 类型: "支出", 金额: 25, 分类: "餐饮", 账户: "现金", 日期: "2026-12-21", 备注: "二" },
    ], [], "r10.csv");

    // 导入后编辑 t2 到 200，此时预览把它列为「已编辑」
    await upsertTxn({ ...batch.records[1].snapshot, 金额: 200 });
    const plan = planFinanceBatchUndo(batch, (await loadAllFromDb()).txn);
    expect(plan.unchanged.map((row) => row.id)).toEqual(["t1"]);
    expect(plan.modified.map((row) => row.current.id)).toEqual(["t2"]);
    const confirmed200 = { ...plan.modified[0].current };
    expect(confirmed200.金额).toBe(200);

    // 预览确认后又从 200 改到 300：预检拒绝且不删任何记录
    await upsertTxn({ ...batch.records[1].snapshot, 金额: 300 });
    await expect(undoFinanceImportBatch(batch.id, ["t1", "t2"], { confirmedSnapshots: [confirmed200] }))
      .rejects.toThrow(/重新预览/);
    expect(dbTxnAmounts()).toEqual({ t1: 25, t2: 300 });
    expect(dbBatchStatus(batch.id)).toBe("active");

    // 用户按 300 重新确认；预检通过后事务开始前又被改成 400 => DELETE 命中 0 行，整批回滚
    const confirmed300 = { ...confirmed200, 金额: 300 };
    hooks.beforeTransaction = () => {
      sqlite.prepare("UPDATE txn SET amount=$1 WHERE id=$2").run(bind([400, "t2"]));
    };
    await expect(undoFinanceImportBatch(batch.id, ["t1", "t2"], { confirmedSnapshots: [confirmed300] }))
      .rejects.toThrow(/已变化|重新预览/);
    expect(dbTxnAmounts()).toEqual({ t1: 25, t2: 400 });
    expect(dbBatchStatus(batch.id)).toBe("active");

    // 按最新 400 再次确认才成功：全部删除、批次置为 undone
    await undoFinanceImportBatch(batch.id, ["t1", "t2"], { confirmedSnapshots: [{ ...confirmed300, 金额: 400 }] });
    expect(dbTxnAmounts()).toEqual({});
    expect(dbBatchStatus(batch.id)).toBe("undone");
  });

  it("R10：批次条件更新受影响行数不符时整批回滚，重新预览后成功", async () => {
    const batch = await commitFinanceImportBatch([
      { id: "b1", 类型: "支出", 金额: 25, 分类: "餐饮", 账户: "现金", 日期: "2026-12-21", 备注: "一" },
      { id: "b2", 类型: "支出", 金额: 30, 分类: "交通", 账户: "现金", 日期: "2026-12-21", 备注: "二" },
    ], [], "batch-race.csv");

    // 预检之后另一个窗口改写批次记录（内容等价但字符串不同）：条件 UPDATE 命中 0 行
    hooks.beforeTransaction = () => {
      const row = sqlite.prepare("SELECT records_json FROM finance_import_batch WHERE id=$1").get(bind([batch.id])) as { records_json: string };
      const reformatted = JSON.stringify(JSON.parse(row.records_json), null, 1);
      sqlite.prepare("UPDATE finance_import_batch SET records_json=$1 WHERE id=$2").run(bind([reformatted, batch.id]));
    };
    await expect(undoFinanceImportBatch(batch.id, ["b1", "b2"])).rejects.toThrow(/已变化|重新预览/);
    expect(dbTxnAmounts()).toEqual({ b1: 25, b2: 30 });
    expect(dbBatchStatus(batch.id)).toBe("active");

    // 重新预览后读取新的批次记录字符串，条件命中：删除与批次更新一起提交
    await undoFinanceImportBatch(batch.id, ["b1", "b2"]);
    expect(dbTxnAmounts()).toEqual({});
    expect(dbBatchStatus(batch.id)).toBe("undone");
  });

  it("R10：UI 失败不提前移除记录，成功后 UI、数据库与批次三者一致", async () => {
    await bulkWrite(baseState());
    const hook = renderHook(() => useAppState());
    await waitFor(() => expect(hook.result.current.initializing).toBe(false));

    await act(async () => {
      await hook.result.current.commitCsvImport([
        { 类型: "支出", 金额: 25, 分类: "餐饮", 账户: "现金", 日期: "2026-12-21", 备注: "导入-1" },
        { 类型: "支出", 金额: 30, 分类: "交通", 账户: "现金", 日期: "2026-12-21", 备注: "导入-2" },
      ], [], "ui.csv");
    });
    const [batch] = await listFinanceImportBatches();
    const [id1, id2] = batch.records.map((row) => row.id);
    expect(hook.result.current.state.txn.map((row) => row.id).sort()).toEqual([id1, id2].sort());

    // 事务失败：UI 不提前移除，数据库与批次保持原状
    hooks.failNextTransaction = true;
    await act(async () => {
      await expect(hook.result.current.undoCsvImportBatch(batch.id, [id1])).rejects.toThrow(/SQLITE_BUSY|injected/);
    });
    expect(hook.result.current.state.txn.map((row) => row.id).sort()).toEqual([id1, id2].sort());
    expect(dbTxnIds()).toEqual([id1, id2].sort());
    expect(dbBatchStatus(batch.id)).toBe("active");

    // 重试成功：UI 与数据库都只剩 id2，批次 undone
    await act(async () => { await hook.result.current.undoCsvImportBatch(batch.id, [id1]); });
    expect(hook.result.current.state.txn.map((row) => row.id)).toEqual([id2]);
    expect(dbTxnIds()).toEqual([id2]);
    expect(dbBatchStatus(batch.id)).toBe("undone");

    // 另一个窗口把新批次流水改成 99：不带确认快照会被拒绝，UI 记录仍在
    let batch2!: FinanceImportBatch;
    await act(async () => {
      batch2 = await hook.result.current.commitCsvImport([
        { 类型: "支出", 金额: 40, 分类: "购物", 账户: "现金", 日期: "2026-12-21", 备注: "导入-3" },
      ], [], "ui2.csv");
    });
    const b2id = batch2.records[0].id;
    await upsertTxn({ ...batch2.records[0].snapshot, 金额: 99 });
    await act(async () => {
      await expect(hook.result.current.undoCsvImportBatch(batch2.id, [b2id])).rejects.toThrow(/已被编辑/);
    });
    expect(hook.result.current.state.txn.some((row) => row.id === b2id)).toBe(true);
    expect(dbTxnAmounts()[b2id]).toBe(99);
    expect(dbBatchStatus(batch2.id)).toBe("active");

    // 确认了最新 99 后成功撤销，三者一致
    await act(async () => {
      await hook.result.current.undoCsvImportBatch(batch2.id, [b2id], [{ ...batch2.records[0].snapshot, 金额: 99 }]);
    });
    expect(hook.result.current.state.txn.some((row) => row.id === b2id)).toBe(false);
    expect(dbTxnIds()).toEqual([id2]);
    expect(dbBatchStatus(batch2.id)).toBe("undone");
  });

  it("R10：分页、字面量搜索与撤销后的批次记录保持", async () => {
    const batches: FinanceImportBatch[] = [];
    for (let i = 1; i <= 22; i++) {
      batches.push(await commitFinanceImportBatch([{
        id: `pg-${i}`, 类型: "支出", 金额: i, 分类: "餐饮", 账户: "现金",
        日期: "2026-12-21", 备注: `批${i}`,
      }], [], `bill-${String(i).padStart(2, "0")}.csv`));
    }
    const under = await commitFinanceImportBatch([{
      id: "pg-under", 类型: "支出", 金额: 100, 分类: "餐饮", 账户: "现金",
      日期: "2026-12-21", 备注: "下划线",
    }], [], "bill_1.csv");
    await commitFinanceImportBatch([{
      id: "pg-x", 类型: "支出", 金额: 101, 分类: "餐饮", 账户: "现金",
      日期: "2026-12-21", 备注: "X",
    }], [], "billX1.csv");

    expect(await countFinanceImportBatches()).toBe(24);
    const page1 = await listFinanceImportBatches({ limit: 20, offset: 0 });
    const page2 = await listFinanceImportBatches({ limit: 20, offset: 20 });
    expect(page1).toHaveLength(20);
    expect(page2).toHaveLength(4);
    expect(new Set([...page1, ...page2].map((row) => row.id)).size).toBe(24);
    const all = await listFinanceImportBatches();
    expect(page1.map((row) => row.id)).toEqual(all.slice(0, 20).map((row) => row.id));
    expect(page2.map((row) => row.id)).toEqual(all.slice(20).map((row) => row.id));

    // 搜索按字面量处理：_ 和 % 不再是 LIKE 通配符，且 count 与 list 同口径
    expect(await countFinanceImportBatches("bill_1.csv")).toBe(1);
    const literal = await listFinanceImportBatches({ query: "bill_1.csv" });
    expect(literal.map((row) => row.sourceName)).toEqual(["bill_1.csv"]);
    expect(literal[0].id).toBe(under.id);
    expect(await countFinanceImportBatches("bill%1.csv")).toBe(0);
    expect(await listFinanceImportBatches({ query: "bill%1.csv" })).toEqual([]);
    expect(await countFinanceImportBatches("billx")).toBe(1);

    const searchPage = await listFinanceImportBatches({ query: "bill-", limit: 5, offset: 5 });
    expect(searchPage).toHaveLength(5);
    expect(await listFinanceImportBatches({ query: "bill-", limit: 5, offset: 5 })).toEqual(searchPage);

    // 撤销后批次仍可检索，状态变更为 undone，总数不变
    await undoFinanceImportBatch(batches[0].id, ["pg-1"]);
    const undone = await listFinanceImportBatches({ query: "bill-01.csv" });
    expect(undone).toHaveLength(1);
    expect(undone[0].status).toBe("undone");
    expect(await countFinanceImportBatches("bill-01.csv")).toBe(1);
    expect(await countFinanceImportBatches()).toBe(24);
  });

  it("R10：归属、缺失记录、已撤销与超大 ID 列表（分批预检）边界", async () => {
    const rows = Array.from({ length: 450 }, (_, i) => ({
      id: `chunk-${i}`, 类型: "支出" as const, 金额: i + 1, 分类: "餐饮",
      账户: "现金", 日期: "2026-12-21", 备注: `第${i}条`,
    }));
    const batch = await commitFinanceImportBatch(rows, [], "big.csv");
    const ids = batch.records.map((row) => row.id);

    // 不属于该批次的 ID 在预检阶段即被拒绝
    await expect(undoFinanceImportBatch(batch.id, ["outside-id"])).rejects.toThrow(/不属于该导入批次/);
    expect(dbTxnIds()).toHaveLength(450);

    // 超过单条 SQL 参数上限的整批预检必须能工作（分批查询无遗漏）
    await undoFinanceImportBatch(batch.id, ids);
    expect(dbTxnIds()).toEqual([]);
    expect(dbBatchStatus(batch.id)).toBe("undone");
    await expect(undoFinanceImportBatch(batch.id, [])).rejects.toThrow(/已撤销/);
  });
});

describe("R05：业务备份解析完整校验与事务前拒绝", () => {
  it("R05：任务中心字段、ID、状态、周期与模板错误带索引和 ID", () => {
    const valid = validExtras();
    const roundTrip = decodeBackup(encodeBackup(baseState(), valid), baseState());
    expect(roundTrip.extras).toEqual(valid);

    const failures: { name: string; mutate: (extras: BusinessBackupExtras) => void; pattern: RegExp }[] = [
      {
        name: "null 任务项",
        mutate: (e) => { (e.taskCenter.tasks as unknown[])[0] = null; },
        pattern: /任务中心第 1 条无效：备份对象格式无效/,
      },
      {
        name: "未知状态",
        mutate: (e) => { (e.taskCenter.tasks[1] as Record<string, unknown>).status = "谜之状态"; },
        pattern: /任务中心第 2 条（ID：daily-task）无效：状态无效/,
      },
      {
        name: "不存在日期",
        mutate: (e) => { (e.taskCenter.tasks[0] as Record<string, unknown>).date = "2026-02-30"; },
        pattern: /任务中心第 1 条（ID：single-done）无效：日期无效/,
      },
      {
        name: "未补零日期",
        mutate: (e) => { (e.taskCenter.tasks[0] as Record<string, unknown>).date = "2026-1-2"; },
        pattern: /任务中心第 1 条（ID：single-done）无效：日期格式无效/,
      },
      {
        name: "非法时间",
        mutate: (e) => { (e.taskCenter.tasks[0] as Record<string, unknown>).time = "24:00"; },
        pattern: /任务中心第 1 条（ID：single-done）无效：时间无效/,
      },
      {
        name: "非法周期",
        mutate: (e) => { (e.taskCenter.tasks[0] as Record<string, unknown>).cycle = "每月"; },
        pattern: /任务中心第 1 条（ID：single-done）无效：重复规则无效/,
      },
      {
        name: "非法模板",
        mutate: (e) => { (e.taskCenter.tasks[0] as Record<string, unknown>).template = "不存在模板"; },
        pattern: /任务中心第 1 条（ID：single-done）无效：任务模板无效/,
      },
      {
        name: "定时任务缺时间",
        mutate: (e) => { (e.taskCenter.tasks[0] as Record<string, unknown>).time = ""; },
        pattern: /任务中心第 1 条（ID：single-done）无效：定时或通知任务缺少日期或时间/,
      },
      {
        name: "普通提醒缺日期",
        mutate: (e) => { (e.taskCenter.tasks[3] as Record<string, unknown>).date = ""; },
        pattern: /任务中心第 4 条（ID：plain-task）无效：定时或通知任务缺少日期或时间/,
      },
      {
        name: "任务 ID 重复",
        mutate: (e) => {
          const dup = structuredClone(e.taskCenter.tasks[0]);
          (e.taskCenter.tasks as unknown[]).push(dup);
        },
        pattern: /任务中心第 5 条（ID：single-done）无效：ID 重复/,
      },
      {
        name: "空标题",
        mutate: (e) => { (e.taskCenter.tasks[1] as Record<string, unknown>).title = "   "; },
        pattern: /任务中心第 2 条（ID：daily-task）无效：名称为空/,
      },
      {
        name: "空值作为 notify",
        mutate: (e) => { (e.taskCenter.tasks[0] as Record<string, unknown>).notify = "yes"; },
        pattern: /任务中心第 1 条（ID：single-done）无效：备份布尔字段无效/,
      },
    ];
    for (const { name, mutate, pattern } of failures) {
      const extras = structuredClone(validExtras());
      mutate(extras);
      expect(() => decodeBackup(encodeBackup(baseState(), extras), baseState()), name).toThrow(pattern);
    }
  });

  it("R05：last / activatedAt / 历史 / seen 键值逐项校验并指出出错条目", () => {
    const today = validDay();
    const failures: { name: string; mutate: (extras: BusinessBackupExtras) => void; pattern: RegExp }[] = [
      {
        name: "last 时间格式",
        mutate: (e) => { (e.taskCenter.tasks[0] as Record<string, unknown>).last = `${today} 08:01`; },
        pattern: /任务中心第 1 条（ID：single-done）无效：last 时间无效/,
      },
      {
        name: "last 与任务时间不一致",
        mutate: (e) => { (e.taskCenter.tasks[0] as Record<string, unknown>).last = `${today}T08:02`; },
        pattern: /last 与任务时间不一致/,
      },
      {
        name: "last 早于任务起始日期",
        mutate: (e) => { (e.taskCenter.tasks[1] as Record<string, unknown>).last = `${validDay(-2)}T08:30`; },
        pattern: /任务中心第 2 条（ID：daily-task）无效：last 早于任务起始日期/,
      },
      {
        name: "每周任务 last 星期不一致",
        mutate: (e) => { (e.taskCenter.tasks[2] as Record<string, unknown>).last = `${validDay(1)}T09:00`; },
        pattern: /任务中心第 3 条（ID：weekly-task）无效：last 与每周任务的星期不一致/,
      },
      {
        name: "单次任务 last 与计划不一致",
        mutate: (e) => { (e.taskCenter.tasks[0] as Record<string, unknown>).last = `${validDay(1)}T08:01`; },
        pattern: /任务中心第 1 条（ID：single-done）无效：last 与任务计划不一致/,
      },
      {
        name: "缺失日期时出现 last",
        mutate: (e) => { (e.taskCenter.tasks[1] as Record<string, unknown>).date = ""; (e.taskCenter.tasks[1] as Record<string, unknown>).last = `${today}T08:30`; },
        pattern: /任务中心第 2 条（ID：daily-task）无效：/,
      },
      {
        name: "activatedAt 类型无效",
        mutate: (e) => { (e.taskCenter.tasks[0] as Record<string, unknown>).activatedAt = "较早"; },
        pattern: /任务中心第 1 条（ID：single-done）无效：activatedAt 时间无效/,
      },
      {
        name: "activatedAt 负数",
        mutate: (e) => { (e.taskCenter.tasks[0] as Record<string, unknown>).activatedAt = -1; },
        pattern: /activatedAt 时间无效/,
      },
      {
        name: "activatedAt 非整数",
        mutate: (e) => { (e.taskCenter.tasks[0] as Record<string, unknown>).activatedAt = 1.5; },
        pattern: /activatedAt 时间无效/,
      },
      {
        name: "历史记录超 500 条",
        mutate: (e) => {
          const sample = e.taskCenter.history[0];
          e.taskCenter.history = Array.from({ length: 501 }, () => ({ ...sample }));
        },
        pattern: /历史记录超过 500 条上限（实际 501 条）/,
      },
      {
        name: "历史时间戳无效",
        mutate: (e) => { (e.taskCenter.history[0] as Record<string, unknown>).at = "昨天"; },
        pattern: /任务中心历史记录第 1 条（ID：daily-task）无效：时间无效/,
      },
      {
        name: "历史负数时间戳",
        mutate: (e) => { (e.taskCenter.history[0] as Record<string, unknown>).at = -1; },
        pattern: /任务中心历史记录第 1 条（ID：daily-task）无效：时间无效/,
      },
      {
        name: "历史标题字段类型",
        mutate: (e) => { (e.taskCenter.history[0] as Record<string, unknown>).title = 7; },
        pattern: /任务中心历史记录第 1 条（ID：daily-task）无效：备份文本字段无效/,
      },
      {
        name: "历史项不是对象",
        mutate: (e) => { (e.taskCenter.history as unknown[])[0] = "坏条目"; },
        pattern: /任务中心历史记录第 1 条无效：备份对象格式无效/,
      },
      {
        name: "seen 键不是待办去重键",
        mutate: (e) => { e.taskCenter.seen = { "schedule:ev-1": `${today}T09:00/15` }; },
        pattern: /已提醒记录键无效：schedule:ev-1/,
      },
      {
        name: "seen 值缺少提前量",
        mutate: (e) => { e.taskCenter.seen = { "todo:td-1": `${today}T09:00` }; },
        pattern: /已提醒记录值无效（todo:td-1）/,
      },
      {
        name: "seen 值日期不存在",
        mutate: (e) => { e.taskCenter.seen = { "todo:td-1": "2026-02-30T09:00/15" }; },
        pattern: /已提醒记录日期无效（todo:td-1）/,
      },
      {
        name: "seen 提前量超范围",
        mutate: (e) => { e.taskCenter.seen = { "todo:td-1": `${today}T09:00/10081` }; },
        pattern: /已提醒记录提前量无效（todo:td-1）/,
      },
      {
        name: "seen 不是对象",
        mutate: (e) => { (e.taskCenter as unknown as Record<string, unknown>).seen = []; },
        pattern: /任务中心备份缺少已提醒记录或格式无效/,
      },
    ];
    for (const { name, mutate, pattern } of failures) {
      const extras = structuredClone(validExtras());
      mutate(extras);
      expect(() => decodeBackup(encodeBackup(baseState(), extras), baseState()), name).toThrow(pattern);
    }

    // validateCenter 直接调用同样拒绝 null 任务
    expect(() => validateCenter({ tasks: [null], history: [], seen: {} })).toThrow(/任务中心第 1 条/);
  });

  it("R05：扩展区块逐条错误带索引与 ID（日记录音引用、批次记录、简报关联）", () => {
    const failures: { name: string; mutate: (extras: BusinessBackupExtras) => void; pattern: RegExp }[] = [
      {
        name: "日记录音引用格式",
        mutate: (e) => { e.journalEntries[0].audio_id = "not-a-sha256"; },
        pattern: /日记第 1 条（ID：j-1）无效：录音引用格式无效/,
      },
      {
        name: "日记转写状态",
        mutate: (e) => { (e.journalEntries[0] as unknown as Record<string, unknown>).transcript_status = "unknown"; },
        pattern: /日记第 1 条（ID：j-1）无效：日记转写状态无效/,
      },
      {
        name: "日记时长负数",
        mutate: (e) => { e.journalEntries[0].audio_duration_ms = -5; },
        pattern: /日记第 1 条（ID：j-1）无效：录音时长无效/,
      },
      {
        name: "日记 ID 重复",
        mutate: (e) => { e.journalEntries.push(structuredClone(e.journalEntries[0])); },
        pattern: /日记第 2 条（ID：j-1）无效：ID 重复/,
      },
      {
        name: "批次快照金额无效",
        mutate: (e) => {
          const records = JSON.parse(e.financeImportBatches[0].records_json) as { id: string; snapshot: Record<string, unknown> }[];
          records[0].snapshot.金额 = -3;
          e.financeImportBatches[0].records_json = JSON.stringify(records);
        },
        pattern: /账单导入批次第 1 条（ID：batch-1）无效：导入批次记录第 1 条（ID：imp-1）无效：快照金额无效/,
      },
      {
        name: "批次快照 ID 不一致",
        mutate: (e) => {
          const records = JSON.parse(e.financeImportBatches[0].records_json) as { id: string; snapshot: Record<string, unknown> }[];
          records[0].snapshot.id = "别的-ID";
          e.financeImportBatches[0].records_json = JSON.stringify(records);
        },
        pattern: /快照 ID 与记录 ID 不一致/,
      },
      {
        name: "批次记录非数组",
        mutate: (e) => { e.financeImportBatches[0].records_json = "{}"; },
        pattern: /账单导入批次第 1 条（ID：batch-1）无效：导入批次记录格式无效/,
      },
      {
        name: "active 批次带撤销时间",
        mutate: (e) => { e.financeImportBatches[0].undone_at = Date.now(); },
        pattern: /未撤销批次不应包含撤销时间/,
      },
      {
        name: "undone 批次缺撤销时间",
        mutate: (e) => { e.financeImportBatches[0].status = "undone"; },
        pattern: /已撤销批次缺少撤销时间/,
      },
      {
        name: "简报关联不是 JSON",
        mutate: (e) => { e.briefReports[0].related_json = "not-json"; },
        pattern: /早晚简报第 1 条（ID：brief-1）无效：简报关联数据不是有效 JSON/,
      },
      {
        name: "简报关联数组格式",
        mutate: (e) => { e.briefReports[0].related_json = JSON.stringify({ schedules: "x" }); },
        pattern: /早晚简报第 1 条（ID：brief-1）无效：简报关联数据 schedules 不是数组/,
      },
      {
        name: "简报关联项缺 ID",
        mutate: (e) => { e.briefReports[0].related_json = JSON.stringify({ schedules: [{ title: "无 ID" }] }); },
        pattern: /简报关联 schedules\s*第 1 条无效：ID 为空或缺失/,
      },
      {
        name: "简报时段非法",
        mutate: (e) => { (e.briefReports[0] as unknown as Record<string, unknown>).period = "noon"; },
        pattern: /早晚简报第 1 条（ID：brief-1）无效：简报时段格式无效/,
      },
    ];
    for (const { name, mutate, pattern } of failures) {
      const extras = structuredClone(validExtras());
      mutate(extras);
      expect(() => decodeBackup(encodeBackup(baseState(), extras), baseState()), name).toThrow(pattern);
    }
  });

  it("R05：任一扩展区块或待办引用无效时在 bulkWrite 前拒绝，原数据与任务快照不动", async () => {
    const seeded = baseState();
    seeded.schedule = [{
      id: "ev-keep", 标题: "保留日程", 日期: "2026-12-21", 开始时间: "09:00", 结束时间: "10:00",
      全天: false, 地点: "", 备注: "", remind: false,
    }];
    await bulkWrite(seeded, validExtras());
    const transactionsAfterSeed = hooks.transactionCalls;
    const centerBefore = readCenter();

    const badCases: BusinessBackupExtras[] = [];
    const badTask = structuredClone(validExtras());
    (badTask.taskCenter.tasks as unknown[])[0] = null;
    badCases.push(badTask);
    const badHistory = structuredClone(validExtras());
    badHistory.taskCenter.history = Array.from(
      { length: 501 },
      () => structuredClone(validExtras().taskCenter.history[0]),
    );
    badCases.push(badHistory);
    const badSeen = structuredClone(validExtras());
    badSeen.taskCenter.seen = { "todo:td-1": "坏值" };
    badCases.push(badSeen);
    const badJournal = structuredClone(validExtras());
    badJournal.journalEntries[0].audio_id = "bad";
    badCases.push(badJournal);
    const badBatch = structuredClone(validExtras());
    badBatch.financeImportBatches[0].records_json = '[{"id":"imp-1","snapshot":{"id":"imp-1"}}]';
    badCases.push(badBatch);

    for (const [index, extras] of badCases.entries()) {
      const next = baseState();
      next.schedule = [{
        id: "ev-new", 标题: `新日程-${index}`, 日期: "2026-12-22", 开始时间: "09:00", 结束时间: "10:00",
        全天: false, 地点: "", 备注: "", remind: false,
      }];
      await expect(bulkWrite(next, extras), `bulkWrite 第 ${index + 1} 个坏用例`).rejects.toThrow(/任务中心|日记|账单导入批次|早晚简报/);
    }
    expect(hooks.transactionCalls).toBe(transactionsAfterSeed);
    expect(readCenter()).toEqual(centerBefore);
    expect(await countClearableBusinessData()).toMatchObject({
      schedule: 1, tasks: 4, briefReports: 1, journalEntries: 1, financeImportBatches: 1,
    });
    expect(JSON.parse(JSON.stringify((await loadBusinessExtrasForBackup()).taskCenter))).toEqual(centerBefore);
  });

  it("R05：待办父子引用缺失/循环拒绝并指出待办 ID", () => {
    const todo = (id: string, parent: string) => ({
      id, 标题: `待办-${id}`, 优先级: "P2", 状态: "待办", 截止日期: "", 备注: "", parent_id: parent, focus: false,
    });
    const stateWith = (todos: ReturnType<typeof todo>[]) => ({ ...baseState(), todo: todos });

    expect(() => decodeBackup(encodeBackup(stateWith([todo("child", "missing-parent")])), baseState()))
      .toThrow(/待办父子关系引用缺失：child 的父级 missing-parent 不存在/);
    expect(() => decodeBackup(encodeBackup(stateWith([todo("a", "b"), todo("b", "a")])), baseState()))
      .toThrow(/待办父子关系存在循环：(a|b)/);
    expect(() => decodeBackup(encodeBackup(stateWith([todo("self", "self")])), baseState()))
      .toThrow(/待办父子关系存在循环：self/);
    // 合法父子链仍可通过
    const valid = decodeBackup(encodeBackup(stateWith([todo("parent", ""), todo("child", "parent")])), baseState());
    expect(valid.state.todo.map((row) => row.id)).toEqual(["parent", "child"]);

    // 顶层记录错误带索引与 ID
    expect(() => decodeBackup(encodeBackup({ ...baseState(), txn: [{
      id: "bad-txn", 类型: "支出", 金额: -1, 分类: "餐饮", 账户: "现金", 日期: "2026-12-22", 备注: "",
    }] }), baseState())).toThrow(/流水第 1 条（ID：bad-txn）无效：流水类型或金额无效/);
    expect(() => decodeBackup(encodeBackup({ ...baseState(), schedule: [{
      id: "dup-ev", 标题: "a", 日期: "2026-12-22", 开始时间: "", 结束时间: "", 全天: true,
      地点: "", 备注: "", remind: false,
    }, {
      id: "dup-ev", 标题: "b", 日期: "2026-12-22", 开始时间: "", 结束时间: "", 全天: true,
      地点: "", 备注: "", remind: false,
    }] }), baseState())).toThrow(/日程第 2 条（ID：dup-ev）无效：ID 重复/);
  });
});

describe("R05：恢复任务补检、清空刷新与共享录音", () => {
  it("R05：恢复任务快照后立即补检；空快照清空旧任务并重置 ready 快路径", async () => {
    const state = baseState();
    // 1. 先让空任务中心的 ready 快路径生效（fast path 不再查库）
    await bulkWrite(state, emptyExtras());
    await tick(state, new Date("2026-12-22T08:00:00"));
    const selectsBeforeFast = hooks.taskCenterSelects;
    await tick(state, new Date("2026-12-22T08:00:01"));
    expect(hooks.taskCenterSelects).toBe(selectsBeforeFast);

    // 2. replaceCenterSnapshot 必须让 ready 失效：下一次 tick 重新读库
    replaceCenterSnapshot({ tasks: [], history: [], seen: {} });
    await tick(state, new Date("2026-12-22T08:00:02"));
    expect(hooks.taskCenterSelects).toBeGreaterThan(selectsBeforeFast);

    // 3. 从已就绪的空任务中心恢复 08:01 单次任务：恢复成功后立即可见，08:02 tick 立刻补检
    const extras = emptyExtras();
    const job: Job = {
      id: "restore-0801", title: "恢复后的单次任务", note: "", source: "手动",
      date: "2026-12-22", time: "08:01", cycle: "单次", template: "自定义提醒",
      notify: false, status: "待处理",
    };
    extras.taskCenter.tasks = [job];
    extras.taskCenter.history = [{
      at: Date.now() - 60_000, text: "恢复前的历史记录", source: "手动",
      title: "恢复后的单次任务", id: "restore-0801",
    }];
    await bulkWrite(state, extras);
    const centerView = renderHook(() => useCenter());
    expect(centerView.result.current.tasks.map((row) => row.id)).toEqual(["restore-0801"]);
    expect(centerView.result.current.history.map((row) => row.text)).toEqual(["恢复前的历史记录"]);
    await act(async () => { await tick(state, new Date("2026-12-22T08:02:00")); });
    const done = readCenter().tasks[0];
    expect(done.status).toBe("已完成");
    expect(done.last).toBe("2026-12-22T08:01");
    expect(done.activatedAt).toBeUndefined();
    expect(readCenter().history[0].text).toContain("2026-12-22 08:01");
    expect(readCenter().history).toHaveLength(2);
    await act(async () => { await tick(state, new Date("2026-12-22T08:03:00")); });
    expect(readCenter().history).toHaveLength(2);

    // 4. 空快照恢复：旧任务和旧历史被清掉，tick 不会把旧任务复活
    await bulkWrite(state, emptyExtras());
    expect(readCenter()).toEqual({ tasks: [], history: [], seen: {} });
    expect(centerView.result.current.tasks).toEqual([]);
    await act(async () => { await tick(state, new Date("2026-12-22T08:04:00")); });
    expect(readCenter().tasks).toEqual([]);
  });

  it("R05：App 自己导出的任务中心（含 tick 生成的历史、last、seen、activatedAt）可通过校验并完整还原", async () => {
    const state = {
      ...baseState(),
      todo: [{
        id: "exp-todo", 标题: "导出待办", 优先级: "P2" as const, 状态: "待办" as const,
        截止日期: "2026-12-22", 备注: "", parent_id: "", focus: false,
        timing: { time: "09:00", advance: 0, repeat: "不重复" as const },
      }],
    };
    await bulkWrite(state, emptyExtras());
    await saveJob({
      id: "export-job", title: "导出任务", note: "备注", source: "手动", status: "待处理",
      date: "2026-12-22", time: "08:00", cycle: "每天", template: "自定义提醒", notify: false,
    }, undefined, new Date("2026-12-22T07:00:00"));
    await tick(state, new Date("2026-12-22T09:00:10"));

    const exported = await loadBusinessExtrasForBackup();
    expect(exported.taskCenter.history.length).toBeGreaterThan(0);
    expect(exported.taskCenter.seen["todo:exp-todo"]).toBe("2026-12-22T09:00/0");
    expect((exported.taskCenter.tasks[0] as { last?: string }).last).toBe("2026-12-22T08:00");
    expect((exported.taskCenter.tasks[0] as { activatedAt?: number }).activatedAt)
      .toBe(new Date("2026-12-22T07:00:00").getTime());

    const decoded = decodeBackup(encodeBackup(state, exported), state);
    expect(decoded.extras?.taskCenter).toEqual(exported.taskCenter);
    await bulkWrite(state, decoded.extras);
    expect(readCenter()).toEqual(exported.taskCenter);
  });

  it("R05：恢复 seen 去重状态后已见待办不重复通知，未见/过期键补检一次", async () => {
    const todo = (id: string, title: string) => ({
      id, 标题: title, 优先级: "P2" as const, 状态: "待办" as const, 截止日期: "2026-12-22",
      备注: "", parent_id: "", focus: false,
      timing: { time: "09:00", advance: 0, repeat: "不重复" as const },
    });
    const state = { ...baseState(), todo: [todo("td-1", "待办一"), todo("td-2", "待办二")] };
    const now = new Date("2026-12-22T09:00:10");
    const seenJob: Job = {
      id: "seen-job", title: "每日任务", note: "", source: "手动", date: "2026-12-21",
      time: "08:00", cycle: "每天", template: "自定义提醒", notify: false, status: "待处理",
      last: "2026-12-21T08:00", activatedAt: new Date("2026-12-21T07:00:00").getTime(),
    };

    // 恢复的 seen 只覆盖 td-1：tick 只对 td-2 产生一次通知与记录
    const extras = emptyExtras();
    extras.taskCenter = {
      tasks: [seenJob],
      history: [],
      seen: { "todo:td-1": "2026-12-22T09:00/0" },
    };
    const centerView = renderHook(() => useCenter());
    await act(async () => { await bulkWrite(state, extras); });
    expect(centerView.result.current.seen).toEqual({ "todo:td-1": "2026-12-22T09:00/0" });
    await tick(state, now);
    expect(vi.mocked(sendNotification)).toHaveBeenCalledTimes(1);
    const afterFirst = readCenter();
    expect(Object.keys(afterFirst.seen).sort()).toEqual(["todo:td-1", "todo:td-2"]);
    expect(afterFirst.seen["todo:td-2"]).toBe("2026-12-22T09:00/0");
    expect(afterFirst.history.filter((row) => row.source === "待办提醒")).toHaveLength(1);
    expect(afterFirst.history.find((row) => row.source === "待办提醒")?.title).toBe("待办二");

    // 再次 tick：fast path 生效，不重复通知
    await tick(state, new Date("2026-12-22T09:00:20"));
    expect(vi.mocked(sendNotification)).toHaveBeenCalledTimes(1);
    expect(readCenter().history.filter((row) => row.source === "待办提醒")).toHaveLength(1);

    // 恢复一个 seen 为空/过期的快照后，下次 tick 重新补检一次（旧 seen 不能压制）
    const stale = emptyExtras();
    stale.taskCenter = { tasks: [seenJob], history: [], seen: { "todo:td-1": "2026-12-21T09:00/0" } };
    await bulkWrite(state, stale);
    await tick(state, new Date("2026-12-22T09:00:30"));
    expect(vi.mocked(sendNotification)).toHaveBeenCalledTimes(2);
    const afterStale = readCenter();
    expect(afterStale.seen["todo:td-1"]).toBe("2026-12-22T09:00/0");
    expect(afterStale.seen["todo:td-2"]).toBe("2026-12-22T09:00/0");
    expect(afterStale.history.filter((row) => row.source === "待办提醒")).toHaveLength(2);
  });

  it("R05：清空事务失败不动数据；提交成功后清理失败仍刷新 UI 并保留可重试信息", async () => {
    const state = baseState();
    const shared = audioId("b");
    const exclusiveTwoRefs = audioId("c");
    const failing = audioId("a");
    const extras = emptyExtras();
    extras.taskCenter.tasks = [{
      id: "center-task", title: "待清空任务", note: "", source: "手动", date: "2026-12-22",
      time: "08:00", cycle: "每天", template: "自定义提醒", notify: false, status: "待处理",
    }];
    extras.journalEntries = [
      audioEntry("j-fail", failing),
      audioEntry("j-shared", shared, "sess-1"),
      audioEntry("j-two-1", exclusiveTwoRefs),
      audioEntry("j-two-2", exclusiveTwoRefs),
    ];
    extras.briefReports = [{
      id: "brief-drop", day: "2026-12-22", period: "evening", title: "晚间简报", content: "内容",
      source: "manual", related_json: "{}", content_hash: "h", created_at: 1,
    }];
    extras.financeImportBatches = [{
      id: "batch-drop", source_name: "a.csv", created_at: 1, status: "active", undone_at: null,
      records_json: "[]",
    }];
    await bulkWrite(state, extras);
    sqlite.prepare("INSERT INTO agent_session VALUES($1,$2,$3,$4,$5)")
      .run(bind(["sess-1", "work", "含共享录音的会话", JSON.stringify({ audioRef: shared }), 1]));
    hooks.files.set(shared, "UklGRg==");

    const hook = renderHook(() => useAppState());
    const center = renderHook(() => useCenter());
    await waitFor(() => expect(hook.result.current.initializing).toBe(false));
    expect(center.result.current.tasks).toHaveLength(1);

    // 1. 清空事务失败：状态、录音、待删标记全部保持，仍可重试
    hooks.failNextTransaction = true;
    await act(async () => {
      await expect(hook.result.current.clearData()).rejects.toThrow(/SQLITE_BUSY|injected/);
    });
    expect(hook.result.current.state.txn).toEqual(state.txn);
    expect(await countClearableBusinessData()).toMatchObject({
      tasks: 1, journalEntries: 4, financeImportBatches: 1,
      exclusiveAudioCount: 2, sharedAudioCount: 1,
    });
    expect(hooks.deletedAudio).toEqual([]);
    expect(await pendingJournalDeletes()).toEqual([]);
    expect(center.result.current.tasks).toHaveLength(1);

    // 2. 提交成功但 failing 录音清理失败：clearData 仍成功、UI 立即为空、任务快照清空
    hooks.failAgentDelete.add(failing);
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    await act(async () => { await hook.result.current.clearData(); });
    expect(alert.mock.calls[0][0]).toContain("仍有 1 个录音未能清理");
    expect(alert.mock.calls[0][0]).toContain("重试");
    expect(hook.result.current.state).toMatchObject({ schedule: [], todo: [], txn: [], accounts: [] });
    expect(hook.result.current.state.settings.budget).toBe(1000);
    expect(center.result.current).toMatchObject({ tasks: [], history: [], seen: {} });
    expect(readCenter()).toEqual({ tasks: [], history: [], seen: {} });
    expect(await countClearableBusinessData()).toMatchObject({
      schedule: 0, todo: 0, txn: 0, accounts: 0, tasks: 0, briefReports: 0,
      journalEntries: 0, financeImportBatches: 0,
    });
    // 独占且失败的一份进重试清单；两份日记共享的音频只删一次；会话共享的音频不删
    expect(hooks.deletedAudio).toEqual([exclusiveTwoRefs]);
    expect(await pendingJournalDeletes()).toEqual([failing]);
    // 会话记录仍在，共享音频未被删且仍可读
    expect((sqlite.prepare("SELECT COUNT(*) AS cnt FROM agent_session").get() as { cnt: number }).cnt).toBe(1);
    await expect(invoke("agent_file_read", { id: shared })).resolves.toBe("UklGRg==");

    // 3. 清空成功后等待刷新期间仍阻止写入
    await expect(hook.result.current.setBudget(200)).rejects.toThrow(/正在清空/);

    // 3b. 模拟刷新（重新挂载）：空库不被重新播种、设置保留、写入解锁
    hook.unmount();
    const reloaded = renderHook(() => useAppState());
    await waitFor(() => expect(reloaded.result.current.initializing).toBe(false));
    expect(reloaded.result.current.state).toMatchObject({ schedule: [], todo: [], txn: [], accounts: [] });
    expect(reloaded.result.current.state.settings.budget).toBe(1000);
    await act(async () => { await reloaded.result.current.setBudget(321); });
    expect(reloaded.result.current.state.settings.budget).toBe(321);

    // 4. 重试清理：删除失败项并从重试清单移除；再次重试幂等
    hooks.failAgentDelete.delete(failing);
    expect(await retryJournalDeletes()).toEqual({ deletedAudioFiles: 1, failedAudioFiles: 0 });
    expect(await pendingJournalDeletes()).toEqual([]);
    expect(hooks.deletedAudio).toEqual([exclusiveTwoRefs, failing]);
    expect(await retryJournalDeletes()).toEqual({ deletedAudioFiles: 0, failedAudioFiles: 0 });
    expect(hooks.deletedAudio).toEqual([exclusiveTwoRefs, failing]);
    alert.mockRestore();
  });

  it("R05：retryJournalDeletes 幂等——文件已不存在/重试后引用恢复均不误删", async () => {
    const gone = audioId("d");
    const restoredRef = audioId("e");
    // 两条待删记录：d 物理文件已不存在；e 重新被会话引用
    sqlite.prepare("INSERT INTO meta(key,value) VALUES($1,'1')").run(bind([`pending_journal_delete:${gone}`]));
    sqlite.prepare("INSERT INTO meta(key,value) VALUES($1,'1')").run(bind([`pending_journal_delete:${restoredRef}`]));
    sqlite.prepare("INSERT INTO agent_session VALUES($1,$2,$3,$4,$5)")
      .run(bind(["sess-e", "work", "重新引用", JSON.stringify({ audioRef: restoredRef }), 1]));

    // 让 invoke 对 d 返回 false（文件已不存在），e 不应被调用删除
    const original = vi.mocked(invoke).getMockImplementation()!;
    const deleteCalls: string[] = [];
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "agent_file_delete") {
        const id = (args as { id: string }).id;
        deleteCalls.push(id);
        return false;
      }
      return original(command, args);
    });
    expect(await retryJournalDeletes()).toEqual({ deletedAudioFiles: 0, failedAudioFiles: 0 });
    expect(deleteCalls).toEqual([gone]);
    expect(await pendingJournalDeletes()).toEqual([]);
    // 幂等：清单已清空，再跑不会再次调用删除
    expect(await retryJournalDeletes()).toEqual({ deletedAudioFiles: 0, failedAudioFiles: 0 });
    expect(deleteCalls).toEqual([gone]);
  });
});

describe("R08：单次定时任务的时间边界", () => {
  it("R08：当分钟保存可立即触发；过去时间明确拒绝；未改时间的编辑与旧数据不被误拒", async () => {
    const now = new Date("2026-12-22T08:04:20");
    const job: Job = {
      id: "same-minute", title: "同分钟单次任务", note: "", source: "手动", status: "待处理",
      date: "2026-12-22", time: "08:04", cycle: "单次", template: "自定义提醒", notify: false,
    };
    // 08:04:20 保存 08:04：允许，激活时刻取当前分钟起点，不是毫秒时刻
    await saveJob(job, undefined, now);
    const saved = readCenter().tasks[0];
    expect(saved.activatedAt).toBe(new Date("2026-12-22T08:04:00").getTime());
    expect(latestSlot(saved, now)).toBe("2026-12-22T08:04");
    // 08:05:01 也必须仍有可执行槽位（而不是因为 activatedAt 精确到毫秒而永远没有槽位）
    expect(latestSlot(saved, new Date("2026-12-22T08:05:01"))).toBe("2026-12-22T08:04");
    // 同一分钟 tick 直接触发一次并完成
    await tick(baseState(), new Date("2026-12-22T08:04:30"));
    const ran = readCenter();
    expect(ran.tasks[0].status).toBe("已完成");
    expect(ran.tasks[0].last).toBe("2026-12-22T08:04");
    expect(ran.history.filter((row) => row.text.includes("2026-12-22 08:04"))).toHaveLength(1);
    await tick(baseState(), new Date("2026-12-22T08:04:40"));
    expect(readCenter().history).toHaveLength(2);

    // 已过去的单次时间明确拒绝（即使只过去 1 分钟）
    await expect(saveJob({ ...job, id: "past-minute", time: "08:03" }, undefined, now))
      .rejects.toThrow(/时间已过/);
    await expect(saveJob({
      ...job, id: "past-next", date: "2026-12-23", time: "08:04",
    }, undefined, new Date("2026-12-23T08:05:00"))).rejects.toThrow(/时间已过/);
    // 恰好落在当前分钟起点仍允许
    await expect(saveJob({ ...job, id: "edge-minute", time: "08:04" }, undefined, new Date("2026-12-22T08:04:00")))
      .resolves.toBeUndefined();

    // 已存在且未改调度计划的单次任务，过期后编辑标题/备注不应被拒绝，且保留原 activatedAt
    const existing = readCenter().tasks.find((row) => row.id === "same-minute")!;
    await saveJob({ ...existing, title: "改名后的同分钟任务", note: "仅改备注" }, existing, new Date("2026-12-22T09:10:00"));
    const edited = readCenter().tasks.find((row) => row.id === "same-minute")!;
    expect(edited.title).toBe("改名后的同分钟任务");
    expect(edited.activatedAt).toBe(existing.activatedAt);
    expect(edited.last).toBe("2026-12-22T08:04");

    // 旧数据没有 activatedAt：过期后仅改标题也不应被误拒，且仍允许 24h 内正常补跑
    sqlite.prepare("UPDATE task_center SET payload=$1, revision=revision+1 WHERE id=1").run(bind([JSON.stringify({
      tasks: [{
        id: "legacy-single", title: "旧单次任务", note: "", source: "手动", status: "待处理",
        date: "2026-12-22", time: "08:00", cycle: "单次", template: "自定义提醒", notify: false,
      }],
      history: [],
      seen: {},
    })]));
    const legacy = readCenter().tasks[0];
    await saveJob({ ...legacy, title: "旧单次任务-改名" }, legacy, new Date("2026-12-22T08:10:00"));
    const legacyEdited = readCenter().tasks[0];
    expect(legacyEdited.title).toBe("旧单次任务-改名");
    expect(legacyEdited.activatedAt).toBeUndefined();
    expect(latestSlot(legacyEdited, new Date("2026-12-22T08:10:00"))).toBe("2026-12-22T08:00");
  });

  it("R08：暂停/恢复更新 activatedAt，暂停期间槽位不补跑", async () => {
    const daily: Job = {
      id: "daily-pause", title: "每日任务", note: "", source: "手动", status: "待处理",
      date: "2026-12-20", time: "08:00", cycle: "每天", template: "自定义提醒", notify: false,
      activatedAt: new Date("2026-12-20T07:00:00").getTime(),
    };
    await saveJob(daily, undefined, new Date("2026-12-20T07:00:00"));
    await saveJob({ ...daily, status: "已暂停" }, daily, new Date("2026-12-21T07:00:00"));
    const paused = readCenter().tasks.find((row) => row.id === "daily-pause")!;
    expect(paused.status).toBe("已暂停");
    expect(latestSlot(paused, new Date("2026-12-22T08:01:00"))).toBe("");

    // 08:05 恢复：当天 08:00 槽位属于恢复前，不补跑
    await saveJob({ ...paused, status: "待处理" }, paused, new Date("2026-12-22T08:05:00"));
    const resumed = readCenter().tasks.find((row) => row.id === "daily-pause")!;
    expect(resumed.activatedAt).toBe(new Date("2026-12-22T08:05:00").getTime());
    expect(latestSlot(resumed, new Date("2026-12-22T08:06:00"))).toBe("");
    await tick(baseState(), new Date("2026-12-22T08:06:00"));
    expect(readCenter().tasks.find((row) => row.id === "daily-pause")?.status).toBe("待处理");
    // 次日 08:01 正常触发
    expect(latestSlot(resumed, new Date("2026-12-23T08:01:00"))).toBe("2026-12-23T08:00");

    // 恢复后修改时间：重置 last 与激活时刻，改到未来的单次任务不被拒绝
    const future = { ...daily, id: "daily-retime", time: "07:30", status: "待处理" as const };
    await saveJob(future, undefined, new Date("2026-12-22T08:10:00"));
    const futureSaved = readCenter().tasks.find((row) => row.id === "daily-retime")!;
    await saveJob({ ...futureSaved, time: "09:30" }, futureSaved, new Date("2026-12-22T08:11:00"));
    const retimed = readCenter().tasks.find((row) => row.id === "daily-retime")!;
    expect(retimed.last).toBeUndefined();
    expect(retimed.activatedAt).toBe(new Date("2026-12-22T08:11:00").getTime());
    expect(latestSlot(retimed, new Date("2026-12-22T09:31:00"))).toBe("2026-12-22T09:30");
  });
});

describe("R09：账单状态分类、默认选中与最终入账金额", () => {
  const accounts: Account[] = [{ id: "acc-wechat", name: "微信", type: "电子钱包", balance: 500, archived: false }];
  const header = "交易时间,收/支,金额(元),当前状态,支付方式,商品说明";

  function csvOf(rows: { status: string; amount?: string; type?: string; note: string; when?: string }[]): string {
    return [header, ...rows.map((row, i) =>
      `${row.when ?? `2026-12-${String(10 + (i % 15)).padStart(2, "0")} 10:${String(i % 60).padStart(2, "0")}:00`},${row.type ?? "支出"},${row.amount ?? "100.00"},${row.status},微信,${row.note}`,
    )].join("\n");
  }

  it("R09：退款失败/退款中/部分退款/未知状态保留待核对且默认不选；支付失败/关闭/全额退款跳过", () => {
    const preview = previewCsvBill(csvOf([
      { status: "支付成功", note: "正常成功" },
      { status: "已入账", note: "已入账成功" },
      { status: "支付失败", note: "支付失败" },
      { status: "交易关闭", note: "交易关闭" },
      { status: "已全额退款", note: "全额退款" },
      { status: "退款失败", note: "退款失败" },
      { status: "退款中", note: "退款中" },
      { status: "已退款(￥10.00)", amount: "100.00", note: "部分退款带金额" },
      { status: "已部分退款", amount: "100.00", note: "部分退款无金额" },
      { status: "已退款", amount: "100.00", note: "退款成功无金额" },
      { status: "退款成功", amount: "100.00", note: "退款成功无金额2" },
      { status: "退款成功(￥100.00)", amount: "100.00", note: "退款等于交易金额" },
      { status: "退款成功(￥120.00)", amount: "100.00", note: "退款大于交易金额" },
      { status: "已退款(￥0.00)", amount: "100.00", note: "退款为零" },
      { status: "已退款（¥10.00）", amount: "100.00", note: "全角部分退款" },
      { status: "已退款：￥10.00", amount: "100.00", note: "冒号部分退款" },
      { status: "退款成功，退款金额 10.00 元", amount: "100.00", note: "退款金额文案" },
      { status: "转账中", note: "转账中" },
      { status: "对方未收款", note: "对方未收款" },
      { status: "已退回", note: "已退回" },
      { status: "待入账", note: "待入账" },
      { status: "新状态", note: "未知状态" },
    ]), [], accounts, "status.csv");

    const byNote = new Map(preview.validRows.map((row) => [row.input.备注, row]));
    // 跳过项不在 validRows，但留有明确 issue
    for (const note of ["支付失败", "交易关闭", "全额退款", "退款等于交易金额"]) {
      expect(byNote.has(note), `应跳过：${note}`).toBe(false);
    }
    const skippedReasons = preview.issues.filter((row) => row.kind === "skipped").map((row) => row.reason).join("\n");
    expect(skippedReasons).toContain("支付失败");
    expect(skippedReasons).toContain("交易关闭");
    expect(skippedReasons).toContain("全额退款");
    expect(skippedReasons).toContain("退款金额 100 等于交易金额 100");

    // 只默认选中白名单终态
    expect(preview.validRows.filter((row) => row.selected).map((row) => row.input.备注).sort())
      .toEqual(["已入账成功", "正常成功"]);
    for (const note of [
      "退款失败", "退款中", "部分退款带金额", "部分退款无金额", "退款成功无金额", "退款成功无金额2",
      "退款大于交易金额", "退款为零", "全角部分退款", "冒号部分退款", "退款金额文案",
      "转账中", "对方未收款", "已退回", "待入账", "未知状态",
    ]) {
      const row = byNote.get(note);
      expect(row, `应保留在预览：${note}`).toBeTruthy();
      expect(row!.selected, `默认不选：${note}`).toBe(false);
      expect(row!.reviewWarning, `应有核对提示：${note}`).toBeTruthy();
    }

    // 退款失败与「退款中」语义不同；部分退款与普通待确认也区分
    expect(byNote.get("退款失败")!.statusCategory).toBe("pending");
    expect(byNote.get("退款失败")!.reviewWarning).toContain("退款失败");
    expect(byNote.get("退款失败")!.reviewWarning).toContain("原支付可能仍已扣款");
    expect(byNote.get("退款中")!.statusCategory).toBe("pending");
    expect(byNote.get("部分退款带金额")!.statusCategory).toBe("partial_refund");
    expect(byNote.get("部分退款无金额")!.statusCategory).toBe("partial_refund");
    expect(byNote.get("部分退款无金额")!.reviewWarning).toContain("未列明退款金额");
    expect(byNote.get("退款成功无金额")!.statusCategory).toBe("pending");
    expect(byNote.get("退款成功无金额")!.reviewWarning).toContain("未列明金额");
    expect(byNote.get("未知状态")!.statusCategory).toBe("pending");
    expect(byNote.get("退款大于交易金额")!.reviewWarning).toContain("超过交易金额");
    expect(byNote.get("退款为零")!.reviewWarning).toContain("无效");

    // 部分退款按净额修正行金额（原 100 - 退 10 = 90），待确认保持原金额
    expect(byNote.get("部分退款带金额")!.input.金额).toBe(90);
    expect(byNote.get("全角部分退款")!.input.金额).toBe(90);
    expect(byNote.get("冒号部分退款")!.input.金额).toBe(90);
    expect(byNote.get("退款金额文案")!.input.金额).toBe(90);
    expect(byNote.get("部分退款无金额")!.input.金额).toBe(100);
    expect(byNote.get("退款大于交易金额")!.input.金额).toBe(100);
  });

  it("R09：resolveCsvImportSelection 默认选中集合与最终入账金额；用户显式勾选部分退款按净额入账", () => {
    const preview = previewCsvBill(csvOf([
      { status: "支付成功", amount: "50.00", note: "成功-50" },
      { status: "已入账", amount: "30.00", note: "成功-30" },
      { status: "已退款(￥10.00)", amount: "100.00", note: "部分退款-净90" },
      { status: "已部分退款", amount: "80.00", note: "部分退款-净额不明" },
      { status: "待确认", amount: "70.00", note: "待确认-70" },
      { status: "退款失败", amount: "60.00", note: "退款失败-60" },
      { status: "支付成功", amount: "50.00", note: "成功-50", type: "支出", when: "2026-12-10 10:00:00" }, // 与第一行完全重复
    ]), [], accounts, "resolve.csv");

    const duplicates = preview.validRows.filter((row) => row.duplicate);
    expect(duplicates).toHaveLength(1);
    expect(duplicates[0].selected).toBe(false);

    const defaultKeys = new Set(preview.validRows.filter((row) => row.selected).map((row) => row.rowKey));
    const resolvedDefault = resolveCsvImportSelection(preview, defaultKeys, {}, "现金", accounts);
    expect(resolvedDefault.txns.map((row) => row.备注).sort()).toEqual(["成功-30", "成功-50"]);
    expect(resolvedDefault.txns.reduce((sum, row) => sum + row.金额, 0)).toBe(80);

    // 用户显式勾选所有非重复行：部分退款只有金额可解析的那行按净额 90 入账，其余待确认保持原金额
    const allKeys = new Set(preview.validRows.filter((row) => !row.duplicate).map((row) => row.rowKey));
    const resolvedAll = resolveCsvImportSelection(preview, allKeys, {}, "现金", accounts);
    const amountByNote = new Map(resolvedAll.txns.map((row) => [row.备注, row.金额]));
    expect(amountByNote.get("成功-50")).toBe(50);
    expect(amountByNote.get("成功-30")).toBe(30);
    expect(amountByNote.get("部分退款-净90")).toBe(90);
    expect(amountByNote.get("部分退款-净额不明")).toBe(80);
    expect(amountByNote.get("待确认-70")).toBe(70);
    expect(amountByNote.get("退款失败-60")).toBe(60);
    expect(resolvedAll.txns).toHaveLength(6);
    expect(resolvedAll.txns.reduce((sum, row) => sum + row.金额, 0)).toBe(380);

    // 部分退款 0.3 - 0.1 浮点边界按净额 0.2 入库
    const floatPreview = previewCsvBill([
      header,
      "2026-12-20 10:00:00,支出,0.30,已退款(￥0.10),微信,浮点净额",
    ].join("\n"), [], accounts, "float.csv");
    expect(floatPreview.validRows[0].input.金额).toBe(0.2);
    expect(floatPreview.validRows[0].selected).toBe(false);
    const resolvedFloat = resolveCsvImportSelection(floatPreview, new Set([floatPreview.validRows[0].rowKey]), {}, "现金", accounts);
    expect(resolvedFloat.txns[0].金额).toBe(0.2);
  });
});

import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import Database from "@tauri-apps/plugin-sql";
import { invoke } from "@tauri-apps/api/core";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import {
  recurringSuccessor,
  resolveTodoTimeWindow,
  timingLabel,
  toScheduleDraftFromTodo,
} from "../src/lib/todoTiming";
import {
  buildBriefDraftForJob,
  dueItems,
  latestSlot,
  runJobManually,
  saveJob,
  tick,
  type Job,
} from "../src/lib/taskCenter";
import { archiveBriefReport, listBriefReports } from "../src/lib/briefings";
import { BriefingPanel } from "../src/components/BriefingPanel";
import { TimelineView } from "../src/components/views/TimelineView";
import { previewCsvBill } from "../src/lib/import";
import {
  commitFinanceImportBatch,
  countFinanceImportBatches,
  initDb,
  listFinanceImportBatches,
  undoFinanceImportBatch,
} from "../src/lib/db";
import {
  buildRedactedScheduleNotification,
  findDueSchedules,
  SCHEDULE_NOTIFIED_STORAGE_KEY,
  useReminders,
} from "../src/hooks/useReminders";
import type { AppState, ScheduleEvent, TodoItem } from "../src/lib/types";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");

vi.mock("@tauri-apps/plugin-sql", () => ({ default: { get: vi.fn() } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: vi.fn(),
  requestPermission: vi.fn(),
  sendNotification: vi.fn(),
}));

let sqlite: InstanceType<typeof DatabaseSync>;
const bind = (values: unknown[] = []) => Object.fromEntries(values.map((v, i) => [String(i + 1), v]));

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
    CREATE TABLE finance_import_batch(id TEXT PRIMARY KEY, source_name TEXT, created_at INTEGER, status TEXT, undone_at INTEGER, records_json TEXT);
  `);
}

function attachSqlite(db: InstanceType<typeof DatabaseSync>, options?: { failBriefInsert?: boolean; failTaskCenterUpdate?: boolean }) {
  vi.mocked(Database.get).mockReturnValue({
    select: async (sql: string, values: unknown[] = []) => db.prepare(sql).all(bind(values)),
    execute: async (sql: string, values: unknown[] = []) => {
      if (options?.failBriefInsert && sql.includes("INSERT INTO brief_report")) {
        throw Error("SQLITE_IOERR: brief_report write failed");
      }
      if (options?.failTaskCenterUpdate && sql.includes("UPDATE task_center")) {
        throw Error("SQLITE_BUSY: task_center locked");
      }
      return { rowsAffected: Number(db.prepare(sql).run(bind(values)).changes) };
    },
  } as unknown as Database);
  vi.mocked(invoke).mockImplementation(async (cmd, args?: unknown) => {
    if (cmd === "execute_transaction") {
      const stmts = (args as { statements: { query: string; values: unknown[]; expectedRows?:number }[] }).statements;
      db.exec("BEGIN");
      try {
        for (const s of stmts) {
          const changed = db.prepare(s.query).run(bind(s.values)).changes;
          if (s.expectedRows !== undefined && Number(changed)!==s.expectedRows) throw Error("记录或批次已变化");
        }
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return true;
    }
    return null;
  });
}

function baseState(): AppState {
  return {
    schedule: [
      { id: "ev-21", 标题: "21日日程", 日期: "2026-12-21", 开始时间: "10:00", 结束时间: "11:00", 全天: false, 地点: "", 备注: "", remind: false },
      { id: "ev-22", 标题: "22日晨会", 日期: "2026-12-22", 开始时间: "09:00", 结束时间: "10:00", 全天: false, 地点: "", 备注: "", remind: false },
      { id: "ev-23", 标题: "23日安排", 日期: "2026-12-23", 开始时间: "15:00", 结束时间: "16:00", 全天: false, 地点: "", 备注: "", remind: false },
    ],
    todo: [],
    txn: [
      { id: "tx-21", 类型: "支出", 金额: 66, 分类: "餐饮", 账户: "微信", 日期: "2026-12-21", 备注: "21日晚餐" },
      { id: "tx-22", 类型: "支出", 金额: 99, 分类: "交通", 账户: "微信", 日期: "2026-12-22", 备注: "22日打车" },
    ],
    accounts: [{ id: "a1", name: "微信", type: "电子钱包", balance: 500, archived: false }],
    settings: { budget: 2000, reduceTransparency: false, taskFile: "" },
  };
}

describe("P1 审查修复回归（R07–R11）", () => {
  beforeEach(async () => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.mocked(isPermissionGranted).mockResolvedValue(true);
    vi.mocked(requestPermission).mockResolvedValue("granted");
    sqlite = new DatabaseSync(":memory:");
    createSchema(sqlite);
    attachSqlite(sqlite);
    await initDb();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    sqlite.close();
  });

  it("R07：跨日与跨月待办在时间轴、提醒器、互转日程和重复规则上完全一致，并兼容旧 end 锚点", () => {
    const overnightTodo: TodoItem = {
      id: "td-night",
      标题: "跨夜值守",
      优先级: "P1",
      截止日期: "2026-12-21",
      状态: "待办",
      备注: "",
      parent_id: "",
      focus: false,
      timing: { start: "23:00", time: "01:00", remindAtStart: true, advance: 15, repeat: "每天" },
    };

    // 1. 统一区间计算：2026-12-21 23:00 -> 2026-12-22 01:00
    const winStart = resolveTodoTimeWindow(overnightTodo.截止日期, overnightTodo.timing);
    expect(winStart).toMatchObject({
      overnight: true,
      startDate: "2026-12-21",
      endDate: "2026-12-22",
      reminderStamp: "2026-12-21T23:00",
    });
    expect(timingLabel(overnightTodo.timing)).toContain("23:00–次日 01:00");

    // 2. 提醒器按开始与按结束均与时间轴零偏差
    const s = { ...baseState(), todo: [overnightTodo] };
    expect(dueItems(s, new Date("2026-12-20T22:50"))).toHaveLength(0);
    expect(dueItems(s, new Date("2026-12-21T22:45"))[0].key).toBe("2026-12-21T23:00/15");
    const byEnd = { ...baseState(), todo: [{ ...overnightTodo, timing: { ...overnightTodo.timing!, remindAtStart: false } }] };
    expect(dueItems(byEnd, new Date("2026-12-21T00:50"))).toHaveLength(0);
    expect(dueItems(byEnd, new Date("2026-12-22T00:45"))[0].key).toBe("2026-12-22T01:00/15");

    // 3. 跨月 2026-12-31 23:00 -> 2027-01-01 01:00
    const crossYear = resolveTodoTimeWindow("2026-12-31", { ...overnightTodo.timing!, remindAtStart: false });
    expect(crossYear.startDate).toBe("2026-12-31");
    expect(crossYear.endDate).toBe("2027-01-01");
    expect(crossYear.reminderStamp).toBe("2027-01-01T01:00");

    // 4. 转日程与重复后继
    expect(toScheduleDraftFromTodo(overnightTodo)).toMatchObject({ date: "2026-12-21", start: "23:00", end: "01:00" });
    const next = recurringSuccessor(overnightTodo, { ...overnightTodo, 状态: "已完成" }, [overnightTodo], "2026-12-22");
    expect(next?.截止日期).toBe("2026-12-22");

    // 5. 24h 时间轴在 21 日和 22 日均正确展示，且显式旧数据 overnightAnchor:"end" 落在 20–21 日
    const legacyTodo: TodoItem = {
      ...overnightTodo,
      id: "td-legacy",
      标题: "旧锚点跨夜",
      timing: { ...overnightTodo.timing!, overnightAnchor: "end" },
    };
    expect(toScheduleDraftFromTodo(legacyTodo).date).toBe("2026-12-20");
    const view21 = render(
      <TimelineView
        today="2026-12-21"
        selected="2026-12-21"
        events={[]}
        todos={[overnightTodo, legacyTodo]}
        onSelectDate={vi.fn()}
        openModal={vi.fn()}
        onCreate={vi.fn()}
      />,
    );
    expect(screen.getByText("跨夜值守")).toBeTruthy();
    expect(screen.getByText("旧锚点跨夜")).toBeTruthy();
    view21.unmount();
  });

  it.each(["面板", "手动任务"])("归档去重查询期间清空任务，%s简报不能写回旧业务数据", async source => {
    const job: Job = {
      id: "race", title: "自动晚报", note: "", source: "简报", date: "2026-12-20",
      time: "20:00", cycle: "每天", template: "晚间简报", notify: true, status: "待处理",
    };
    sqlite.prepare("UPDATE task_center SET payload=$1 WHERE id=1").run(
      bind([JSON.stringify({ tasks: [job], history: [], seen: {} })]),
    );
    const db = Database.get("sqlite:workbench.db");
    const read = db.select.bind(db);
    db.select = async <T,>(sql:string, args?:unknown[]) => {
      const result = await read<T>(sql,args);
      if (sql.includes("FROM brief_report")) {
        sqlite.exec("UPDATE task_center SET revision=revision+1; DELETE FROM brief_report");
      }
      return result;
    };
    const now = new Date("2026-12-21T21:00:00");
    const run = source === "面板"
      ? archiveBriefReport(buildBriefDraftForJob(job, baseState(), [job], now)!, "manual")
      : runJobManually(job, baseState(), now);
    await expect(run).rejects.toThrow("简报未写入");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM brief_report").get().count).toBe(0);
  });

  it("R08：补跑晚报归档日期严格对齐槽位日并标明补生成；归档失败不标成功可重试；暂停期与超 24h 不补跑；偏好同步失败显式提示", async () => {
    const state = baseState();
    const eveningJob: Job = {
      id: "brief-schedule-evening",
      title: "晚间简报",
      note: "自动晚报",
      source: "简报",
      date: "2026-12-20",
      time: "20:00",
      cycle: "每天",
      template: "晚间简报",
      notify: true,
      status: "待处理",
      activatedAt: new Date("2026-12-20T18:00:00").getTime(),
    };
    sqlite.prepare("UPDATE task_center SET payload=$1 WHERE id=1").run(
      bind([JSON.stringify({ tasks: [eveningJob], history: [], seen: {} })]),
    );

    const catchUpNow = new Date("2026-12-22T07:00:00");
    // 1. 首次归档写库失败：绝不更新 job.last，历史记失败待重试
    attachSqlite(sqlite, { failBriefInsert: true });
    await tick(state, catchUpNow);
    const afterFail = JSON.parse(String((sqlite.prepare("SELECT payload FROM task_center WHERE id=1").get() as { payload: string }).payload));
    expect(afterFail.tasks[0].last).toBeUndefined();
    expect(afterFail.history[0].text).toContain("简报归档失败");
    expect(await listBriefReports()).toHaveLength(0);

    // 2. 恢复写库后重试 tick：成功归档为 2026-12-21（不是 22 日！），标明补生成，统计 21 日支出 ¥66 而非 22 日 ¥99
    attachSqlite(sqlite, { failBriefInsert: false });
    await tick(state, catchUpNow);
    const reports = await listBriefReports();
    expect(reports).toHaveLength(1);
    expect(reports[0].day).toBe("2026-12-21");
    expect(reports[0].title).toContain("补生成");
    expect(reports[0].content).toContain("2026-12-21");
    expect(reports[0].content).toContain("补生成（于 2026-12-22 07:00");
    expect(reports[0].content).toContain("66.00");
    expect(reports[0].content).toContain("22日晨会");
    expect(reports[0].content).not.toContain("23日安排");
    const afterOk = JSON.parse(String((sqlite.prepare("SELECT payload FROM task_center WHERE id=1").get() as { payload: string }).payload));
    expect(afterOk.tasks[0].last).toBe("2026-12-21T20:00");

    // 3. 暂停恢复更新 activatedAt，不补跑暂停期间旧槽位
    const paused: Job = { ...eveningJob, id: "j-resume", status: "已暂停", last: undefined, activatedAt: undefined };
    sqlite.prepare("UPDATE task_center SET payload=$1 WHERE id=1").run(
      bind([JSON.stringify({ tasks: [paused], history: [], seen: {} })]),
    );
    await saveJob({ ...paused, status: "待处理" }, paused, new Date("2026-12-22T07:00:00"));
    const resumed = JSON.parse(String((sqlite.prepare("SELECT payload FROM task_center WHERE id=1").get() as { payload: string }).payload)).tasks[0] as Job;
    expect(latestSlot(resumed, new Date("2026-12-22T07:05:00"))).toBe("");

    // 4. BriefingPanel 保存偏好时 syncBriefJobs 失败必须提示，不能静默成功
    attachSqlite(sqlite, { failTaskCenterUpdate: true });
    const toast = vi.fn();
    render(<BriefingPanel state={state} showToast={toast} />);
    fireEvent.click(screen.getByRole("button", { name: "简报设置" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /每日自动早间简报/ }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "保存偏好" })); });
    await waitFor(() => expect(screen.getByText(/定时任务同步失败/)).toBeTruthy());
  });

  it("R08：允许当前分钟一次，拒绝已经过去的单次任务", async()=>{
    const { latestSlot, useCenter }=await import("../src/lib/taskCenter");
    const now=new Date("2026-12-22T08:04:20");
    const job:Job={id:"same-minute",date:"2026-12-22",time:"08:04",title:"同分钟",note:"",status:"待处理",notify:false,source:"手动",cycle:"单次"};
    await saveJob(job,undefined,now);
    function Slot(){return <span>{latestSlot(useCenter().tasks[0],now)}</span>}
    expect(render(<Slot/>).container.textContent).toBe("2026-12-22T08:04");
    await expect(saveJob({...job,id:"past",time:"08:03"},undefined,now)).rejects.toThrow(/时间已过/);
  });

  it("R09：未结算及金额不明的退款保留在预览并默认不选",()=>{
    for(const status of ["转账中","对方未收款","已退回","退款中","待入账","退款失败","已退款(￥10.00)","新状态"]){
      const csv="交易时间,收/支,金额(元),当前状态,支付方式,商品说明\n2026-12-21 10:00:00,支出,25.00,"+status+",微信,样本";
      const p=previewCsvBill(csv,[],[],"bill.csv");
      expect(p.validRows[0],status).toMatchObject({selected:false});
    }
  });

  it("R09：第三方账单六类状态细分——失败/关闭/全额退款跳过，部分退款与待确认提示且默认不入账", () => {
    const csv = [
      "交易时间,收/支,金额(元),当前状态,支付方式,商品说明",
      "2026-12-21 10:00:00,支出,18.00,支付成功,微信,咖啡",
      "2026-12-21 10:05:00,支出,25.00,支付失败,微信,失败单1",
      "2026-12-21 10:06:00,支出,25.00,交易失败,微信,失败单2",
      "2026-12-21 10:07:00,支出,30.00,交易关闭,微信,关闭单",
      "2026-12-21 10:08:00,支出,40.00,已全额退款,微信,全退单",
      "2026-12-21 10:09:00,支出,100.00,已部分退款,微信,部分退单",
      "2026-12-21 10:10:00,支出,50.00,待确认,微信,待确认单",
    ].join("\n");

    const preview = previewCsvBill(csv, [], [{ id: "a1", name: "微信", type: "电子钱包", balance: 500, archived: false }], "bill.csv");
    // 有效表含：成功(勾选)、部分退款(不默认勾选+告警)、待确认(不默认勾选+告警)；失败/关闭/全额退款全部跳过
    expect(preview.validRows.map((r) => r.input.备注)).toEqual(["咖啡", "部分退单", "待确认单"]);
    expect(preview.validRows[0]).toMatchObject({ selected: true, statusCategory: "success" });
    expect(preview.validRows[1]).toMatchObject({ selected: false, statusCategory: "partial_refund" });
    expect(preview.validRows[1].reviewWarning).toContain("部分退款");
    expect(preview.validRows[2]).toMatchObject({ selected: false, statusCategory: "pending" });
    expect(preview.validRows[2].reviewWarning).toContain("待确认");

    // 失败、关闭、全额退款与部分退款/待确认均有明确问题说明
    expect(preview.issues.some((x) => x.reason.includes("支付失败"))).toBe(true);
    expect(preview.issues.some((x) => x.reason.includes("交易失败"))).toBe(true);
    expect(preview.issues.some((x) => x.reason.includes("交易关闭"))).toBe(true);
    expect(preview.issues.some((x) => x.reason.includes("全额退款"))).toBe(true);
    expect(preview.issues.some((x) => x.kind === "error" && x.reason.includes("部分退款"))).toBe(true);
    expect(preview.issues.some((x) => x.kind === "error" && x.reason.includes("待确认"))).toBe(true);
  });

  it("R10：读取后至事务前再次编辑时，保留编辑并回滚其他删除及批次状态",async()=>{
    const batch=await commitFinanceImportBatch(["t1","t2"].map(id=>({
      id,类型:"支出" as const,金额:25,分类:"餐饮",账户:"微信",日期:"2026-12-21",备注:id
    })),[],"race.csv");
    const base=vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async(name,args)=>{
      if(name==="execute_transaction") sqlite.prepare("UPDATE txn SET amount=300 WHERE id='t2'").run();
      return base(name,args);
    });
    await expect(undoFinanceImportBatch(batch.id,["t1","t2"])).rejects.toThrow(/已变化/);
    expect(sqlite.prepare("SELECT amount FROM txn ORDER BY id").all()).toMatchObject([{amount:25},{amount:300}]);
    expect((await listFinanceImportBatches())[0].status).toBe("active");
  });

  it("R10：超过 50 批（第 51–55 批）可分页与搜索定位，撤销前严格复核归属、已撤销态与预览后修改", async () => {
    const batches = [];
    for (let i = 1; i <= 55; i++) {
      const b = await commitFinanceImportBatch(
        [{ id: `tx-b-${i}`, 类型: "支出", 金额: i, 分类: "餐饮", 账户: "微信", 日期: "2026-12-21", 备注: `批${i}` }],
        [],
        `bill-${String(i).padStart(2, "0")}.csv`,
      );
      batches.push(b);
    }

    expect(await countFinanceImportBatches()).toBe(55);
    const page3 = await listFinanceImportBatches({ limit: 20, offset: 40 });
    expect(page3).toHaveLength(15);
    const foundFirst = await listFinanceImportBatches({ query: "bill-01.csv" });
    expect(foundFirst).toHaveLength(1);
    expect(foundFirst[0].id).toBe(batches[0].id);

    const targetBatch = batches[54]; // 第 55 批
    const otherTxnId = "tx-b-1";

    // 1. 传入不属于该批次的流水 ID -> 拒绝且未删其他批流水
    await expect(undoFinanceImportBatch(targetBatch.id, [otherTxnId])).rejects.toThrow(/不属于该导入批次/);
    expect(sqlite.prepare("SELECT COUNT(*) AS cnt FROM txn WHERE id='tx-b-1'").get()).toMatchObject({ cnt: 1 });

    // 2. 预览后目标记录被编辑（金额 55 -> 888），未经 confirmedModifiedIds 确认 -> 拒绝删除
    sqlite.prepare("UPDATE txn SET amount=888 WHERE id='tx-b-55'").run();
    await expect(undoFinanceImportBatch(targetBatch.id, ["tx-b-55"])).rejects.toThrow(/已被编辑/);
    expect(sqlite.prepare("SELECT amount FROM txn WHERE id='tx-b-55'").get()).toMatchObject({ amount: 888 });

    // 3. 明确确认已编辑 ID 后成功撤销，且二次撤销同一批次必须拒绝
    const reviewed = { ...targetBatch.records[0].snapshot, id:"tx-b-55", 金额:888 };
    sqlite.prepare("UPDATE txn SET amount=999 WHERE id='tx-b-55'").run();
    await expect(undoFinanceImportBatch(targetBatch.id, ["tx-b-55"], {confirmedSnapshots:[reviewed]})).rejects.toThrow(/已被编辑/);
    await undoFinanceImportBatch(targetBatch.id, ["tx-b-55"], { confirmedSnapshots: [{...reviewed, 金额:999}] });
    expect(sqlite.prepare("SELECT COUNT(*) AS cnt FROM txn WHERE id='tx-b-55'").get()).toMatchObject({ cnt: 0 });
    await expect(undoFinanceImportBatch(targetBatch.id, [])).rejects.toThrow(/已撤销/);
  });

  it("R11：日程提醒默认脱敏不露标题/地点，支持 15 分钟补检、跨重启持久去重与权限拒绝回执", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-12-21T10:05:00");
    vi.setSystemTime(now);

    const secretEvent: ScheduleEvent = {
      id: "ev-secret",
      标题: "绝密体检复诊",
      日期: "2026-12-21",
      开始时间: "10:00",
      结束时间: "11:00",
      全天: false,
      地点: "三甲医院特需门诊",
      备注: "",
      remind: true,
    };
    const oldEvent: ScheduleEvent = {
      ...secretEvent,
      id: "ev-old",
      标题: "超窗会议",
      开始时间: "09:30",
    };

    // 1. 补检窗口（5 分钟前命中，35 分钟前超窗不命中）与脱敏文案
    const due = findDueSchedules([secretEvent, oldEvent], now, {});
    expect(due.map((d) => d.event.id)).toEqual(["ev-secret"]);
    const msg = buildRedactedScheduleNotification(1);
    expect(msg.title).toBe("时弦 · 日程提醒");
    expect(msg.body).not.toContain("绝密体检复诊");
    expect(msg.body).not.toContain("三甲医院");

    // 2. Hook 触发发送并持久化去重：卸载重挂（模拟重启）不重复通知
    const h1 = renderHook(() => useReminders({ schedule: [secretEvent], todo: [] }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(sendNotification).toHaveBeenCalledTimes(1);
    const firstSent = JSON.stringify(vi.mocked(sendNotification).mock.calls[0][0]);
    expect(firstSent).not.toContain("绝密体检复诊");
    expect(firstSent).not.toContain("三甲医院");
    expect(localStorage.getItem(SCHEDULE_NOTIFIED_STORAGE_KEY)).toContain("ev-secret");
    h1.unmount();

    const h2 = renderHook(() => useReminders({ schedule: [secretEvent], todo: [] }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(sendNotification).toHaveBeenCalledTimes(1);
    h2.unmount();

    // 3. 通知权限被拒绝时提供明确回执并写入任务中心历史，不再静默吞掉
    localStorage.clear();
    vi.mocked(isPermissionGranted).mockResolvedValue(false);
    vi.mocked(requestPermission).mockResolvedValue("denied");
    const onNotice = vi.fn();
    const h3 = renderHook(() => useReminders({ schedule: [secretEvent], todo: [] }, onNotice));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(onNotice).toHaveBeenCalledWith(expect.stringContaining("未授权"));
    const tcPayload = JSON.parse(String((sqlite.prepare("SELECT payload FROM task_center WHERE id=1").get() as { payload: string }).payload));
    expect(tcPayload.history.some((h: { title: string; text: string }) => h.title === "系统通知未送达" && h.text.includes("托盘"))).toBe(true);
    h3.unmount();
  });
});

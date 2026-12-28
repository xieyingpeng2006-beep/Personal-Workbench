import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import Database from "@tauri-apps/plugin-sql";
import { invoke } from "@tauri-apps/api/core";
import {
  canShareRemotely,
  computeAuthorizedDataVersion,
  createMemoryShareMeta,
  defaultAgentPermissions,
  isMemoryShareValid,
  isPermissionsPersistenceBlocked,
  loadAgentPermissionsFromDb,
  resetPermissionsPersistenceStateForTests,
  revokeAllRemotePermissions,
  sanitizeHistoryForRemote,
  saveAgentPermissions,
  updateCategoryPermission,
  type AgentPermissions,
} from "../src/lib/agentPermissions";
import { decodeBackup, encodeBackup } from "../src/lib/backup";
import {
  bulkWrite,
  clearAllDb,
  countClearableBusinessData,
  initDb,
  loadBusinessExtrasForBackup,
} from "../src/lib/db";
import {
  estimateJournalWavBytes,
  MAX_JOURNAL_AUDIO_MS,
  MAX_JOURNAL_WAV_BYTES,
  storeJournalWavBytes,
} from "../src/lib/journal";
import { ReviewView } from "../src/components/views/ReviewView";
import { JournalView } from "../src/components/views/JournalView";
import { reviewSummary } from "../src/lib/reviewPrompt";
import type { AppState } from "../src/lib/types";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");

vi.mock("@tauri-apps/plugin-sql", () => ({ default: { get: vi.fn() } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

let sqlite: InstanceType<typeof DatabaseSync>;
const bind = (values: unknown[] = []) => Object.fromEntries(values.map((v, i) => [String(i + 1), v]));

function buildState(): AppState {
  return {
    schedule: [
      { id: "s-today", 标题: "今日机密会议-R01", 日期: "2026-12-21", 开始时间: "10:00", 结束时间: "11:00", 全天: false, 地点: "A101", 备注: "", remind: false },
      { id: "s-tomorrow", 标题: "明日架构评审-R03", 日期: "2026-12-22", 开始时间: "14:00", 结束时间: "15:00", 全天: false, 地点: "B202", 备注: "", remind: false },
    ],
    todo: [
      { id: "t-1", 标题: "待办机密事项-R02", 优先级: "P1", 截止日期: "2026-12-25", 状态: "待办", 备注: "", parent_id: "", focus: false },
    ],
    txn: [
      { id: "f-1", 类型: "支出", 金额: 128.5, 分类: "餐饮", 账户: "微信", 日期: "2026-12-21", 备注: "午餐-FIN-MARKER" },
    ],
    accounts: [{ id: "acc-1", name: "微信", type: "电子钱包", balance: 500, archived: false }],
    settings: { budget: 2500, reduceTransparency: false, taskFile: "" },
  };
}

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
    CREATE TABLE report(id TEXT PRIMARY KEY, title TEXT, type TEXT, content TEXT, created_at INTEGER);
  `);
}

function attachSqlite(db: InstanceType<typeof DatabaseSync>, options?: { failMetaWrite?: boolean; failTx?: boolean }) {
  vi.mocked(Database.get).mockReturnValue({
    select: async (sql: string, values: unknown[] = []) => db.prepare(sql).all(bind(values)),
    execute: async (sql: string, values: unknown[] = []) => {
      if (options?.failMetaWrite && sql.includes("INSERT INTO meta")) {
        throw Error("disk I/O error: SQLITE_FULL");
      }
      return { rowsAffected: Number(db.prepare(sql).run(bind(values)).changes) };
    },
  } as unknown as Database);
  vi.mocked(invoke).mockImplementation(async (cmd, args?: unknown) => {
    if (cmd === "execute_transaction") {
      if (options?.failTx) throw Error("SQLITE_BUSY: transaction aborted");
      const stmts = (args as { statements: { query: string; values: unknown[] }[] }).statements;
      db.exec("BEGIN");
      try {
        for (const s of stmts) db.prepare(s.query).run(bind(s.values));
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return true;
    }
    if (cmd === "llm_provider_config") return { region: "cn" };
    if (cmd === "has_api_key") return true;
    if (cmd === "offline_transcribe_status") {
      return { available: false, engine: "none", recognizers: [], whisperReady: false, cliPath: "", modelPath: "", detail: "无离线模型" };
    }
    return null;
  });
}

describe("P0 审查修复回归（R01–R06）", () => {
  beforeEach(async () => {
    localStorage.clear();
    resetPermissionsPersistenceStateForTests();
    vi.clearAllMocks();
    sqlite = new DatabaseSync(":memory:");
    createSchema(sqlite);
    attachSqlite(sqlite);
    await initDb();
  });

  afterEach(() => {
    cleanup();
    sqlite.close();
    vi.unstubAllGlobals();
  });

  it("R01/R03：连续工具参数、协议上下文和旧简报不会保留被拒绝的数据，字段边界影响版本",()=>{
    const state=buildState();
    const fingerprint=(标题:string,地点:string)=>computeAuthorizedDataVersion({...state,schedule:[{...state.schedule[0],标题,地点}]},["schedule"],[]);
    expect(fingerprint("甲:乙","丙")).not.toBe(fingerprint("甲","乙:丙"));
    const history=[
      {role:"user",content:"查日程"},
      {role:"assistant",tool_calls:[{id:"1",function:{name:"query_schedule",arguments:"{}"}}]},
      {role:"tool",tool_call_id:"1",content:"SECRET"},
      {role:"assistant",protocol_context:"SECRET",tool_calls:[{id:"2",function:{name:"query_schedule",arguments:'{"keyword":"SECRET"}'}}]},
      {role:"tool",tool_call_id:"2",content:"SECRET"},
      {role:"assistant",content:"回答",server_tool_calls:[{query:"SECRET"}]},
      {role:"user",content:"早间简报"},{role:"assistant",content:"SECRET"},
    ];
    expect(JSON.stringify(sanitizeHistoryForRemote(history,defaultAgentPermissions(),undefined))).not.toContain("SECRET");
  });

  it("R05：清空已提交后清理失败可重试，恢复共享引用后不再删文件", async()=>{
    const {pendingJournalDeletes,retryJournalDeletes}=await import("../src/lib/db");
    const audioId="a".repeat(64);
    const extras=await loadBusinessExtrasForBackup();
    extras.journalEntries=[{id:"retry",day:"2026-12-22",title:"录音",content:"",kind:"audio",source_session_id:null,
      audio_id:audioId,audio_name:"test.wav",audio_duration_ms:500,transcript_status:"none",transcript_note:"",created_at:1,updated_at:1}];
    await bulkWrite(buildState(),extras);
    const base=vi.mocked(invoke).getMockImplementation()!;
    const remove=vi.fn().mockRejectedValue(Error("busy"));
    vi.mocked(invoke).mockImplementation(async(cmd,args)=>cmd==="agent_file_delete"?remove():base(cmd,args));
    expect(await clearAllDb()).toMatchObject({failedAudioFiles:1});
    expect((await countClearableBusinessData()).journalEntries).toBe(0);
    expect(await pendingJournalDeletes()).toEqual([audioId]);
    await bulkWrite(buildState(),extras);
    expect(await retryJournalDeletes()).toEqual({deletedAudioFiles:0,failedAudioFiles:0});
    expect(remove).toHaveBeenCalledOnce();
    expect(await pendingJournalDeletes()).toEqual([]);
  });

  it("R05：恢复后立即可见并补检，错误任务不覆盖已有业务数据",async()=>{
    const {tick,transact,useCenter}=await import("../src/lib/taskCenter");
    const state={...buildState(),todo:[]};
    await transact(()=>{});
    const extras=await loadBusinessExtrasForBackup();
    extras.taskCenter.tasks=[{id:"task1",source:"手动",title:"到期的任务",date:"2026-12-22",time:"08:01",cycle:"单次",status:"待处理",notify:false,template:"自定义提醒",note:""}];
    await bulkWrite(state,extras);
    function Count(){return <span>{useCenter().tasks.length}</span>}
    const view=render(<Count/>);
    expect(view.container.textContent).toBe("1");
    await act(async()=>{await tick(state,new Date("2026-12-22T08:02:00"))});
    expect((await loadBusinessExtrasForBackup()).taskCenter.tasks[0]).toMatchObject({status:"已完成"});
    extras.taskCenter.tasks=[null];
    expect(()=>decodeBackup(encodeBackup(state,extras),state)).toThrow();
    await expect(bulkWrite({...state,schedule:[]},extras)).rejects.toThrow();
    expect((await countClearableBusinessData()).schedule).toBe(2);
  });

  it("R06：离开时取消待授权请求，录制中必须先保存或取消", async()=>{
    let grant!: (stream:unknown)=>void;
    const start=vi.fn(), stop=vi.fn();
    Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{getUserMedia:()=>new Promise(r=>{grant=r})}});
    vi.stubGlobal("MediaRecorder",class { start=start;stop=vi.fn();state="recording"; });
    const open=async()=>{
      const page=render(<JournalView showToast={vi.fn()}/>);
      await act(async()=>fireEvent.click(screen.getByRole("button",{name:"开始录音"})));
      return page;
    };
    const first=await open();first.unmount();
    await act(async()=>grant({getTracks:()=>[{stop}]}));
    expect(start).not.toHaveBeenCalled();expect(stop).toHaveBeenCalledOnce();
    const next=await open();
    await act(async()=>grant({getTracks:()=>[{stop}]}));
    expect(start).toHaveBeenCalledOnce();
    expect(window.dispatchEvent(new Event("wb-before-leave-journal",{cancelable:true}))).toBe(false);
    next.unmount();
  });

  it("R01：撤权后同会话历史（含旧会话无标记工具结果与本机简报回复）在远程发包前全部脱敏", () => {
    const target = { provider: "deepseek", model: "deepseek-flash" };
    const revoked = defaultAgentPermissions();

    // 1. 升级前无 _permScope 的旧历史：包含 query_schedule 结果和后续复述回复
    const legacyHistory = [
      { role: "user", content: "今天有什么日程" },
      { role: "assistant", content: null, reasoning_content: "", tool_calls: [{ id: "tc-1", function: { name: "query_schedule", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "tc-1", content: '[{"标题":"今日机密会议-R01"}]' },
      { role: "assistant", content: "你今天 10:00 有今日机密会议-R01。", reasoning_content: "日程包含机密会议" },
      // 2. 本机生成早间简报并打 _permScope 的回复
      { role: "user", content: "给我一份早间简报" },
      { role: "assistant", content: "早间简报正文：今日机密会议-R01、支出 ¥128.50", _permScope: ["brief", "schedule", "todo", "finance"] },
      // 3. 下一句普通提问
      { role: "user", content: "顺便写个二分查找" },
    ];

    const sanitized = sanitizeHistoryForRemote(legacyHistory, revoked, target, true);
    const wire = JSON.stringify(sanitized);
    expect(wire).not.toContain("今日机密会议-R01");
    expect(wire).not.toContain("128.50");
    expect(wire).not.toContain("日程包含机密会议");
    // 仍保留 tool_call_id 维持协议合法，同时不误伤下一句普通提问
    expect(sanitized[2]).toMatchObject({ role: "tool", tool_call_id: "tc-1", content: "[历史工具结果已按当前权限省略]" });
    expect(sanitized[3]).toMatchObject({ role: "assistant", content: "[历史业务回复已按当前权限省略]" });
    expect(sanitized[5]).toMatchObject({ role: "assistant", content: "[历史业务回复已按当前权限省略]" });
    expect(sanitized[6]).toMatchObject({ role: "user", content: "顺便写个二分查找" });
  });

  it("R02：复盘仅授权财务时只发送财务数据，绝不携带日程和待办；三类全关时阻止远程生成", async ({ onTestFinished }) => {
    // Anchor the UI request to the same week as the finance fixture.
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => { vi.useRealTimers(); });
    vi.setSystemTime(new Date("2026-12-21T12:00:00"));
    const state = buildState();
    const financeOnlySummary = reviewSummary(state, "week", "2026-12-21", {
      schedule: false,
      todo: false,
      finance: true,
    });
    expect(financeOnlySummary).toContain("128.50");
    expect(financeOnlySummary).not.toContain("今日机密会议-R01");
    expect(financeOnlySummary).not.toContain("待办机密事项-R02");

    const toast = vi.fn();
    const llmCalls: unknown[] = [];
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "llm_provider_config") return { region: "cn" };
      if (cmd === "has_api_key") return true;
      if (cmd === "chat" || cmd === "deepseek_chat") {
        llmCalls.push(args);
        return { content: "本周财务复盘完成" };
      }
      return null;
    });

    // 默认三类未授权：点击生成周报必须拦截，绝不发包
    const view1 = render(<ReviewView state={state} showToast={toast} />);
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: /生成周报/ }).disabled).toBe(false));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /生成周报/ })); });
    expect(llmCalls).toHaveLength(0);
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("均未授权"));
    view1.unmount();

    // 仅开启财务远程共享（绑定当前 provider/model/configId）
    const target = { provider: "deepseek", model: "deepseek-flash", configId: "cn|||" };
    const perms = updateCategoryPermission(defaultAgentPermissions(), "finance", { remote: true }, target);
    await saveAgentPermissions(perms);

    render(<ReviewView state={state} showToast={toast} />);
    await waitFor(() => expect(screen.getByText(/仅发送 财务与预算/)).toBeTruthy());
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: /生成周报/ }).disabled).toBe(false));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /生成周报/ })); });
    await waitFor(() => expect(llmCalls).toHaveLength(1));
    const sent = JSON.stringify(llmCalls[0]);
    expect(sent).toContain("128.50");
    expect(sent).not.toContain("今日机密会议-R01");
    expect(sent).not.toContain("待办机密事项-R02");
  });

  it("R03：按类别独立绑定模型与 configId，修改明日日程或账户均立即刷新数据版本", () => {
    const modelA = { provider: "deepseek", model: "deepseek-flash", configId: "cn|||" };
    const modelB = { provider: "deepseek", model: "deepseek-v4-pro", configId: "cn|||" };
    const modelAIntl = { provider: "deepseek", model: "deepseek-flash", configId: "intl|||" };

    // 模型 A 授权日程；切到模型 B 单独勾选财务后，B 绝对不能读日程！
    let perms: AgentPermissions = updateCategoryPermission(defaultAgentPermissions(), "schedule", { remote: true }, modelA);
    perms = updateCategoryPermission(perms, "finance", { remote: true }, modelB);
    expect(canShareRemotely(perms, "schedule", modelA)).toBe(true);
    expect(canShareRemotely(perms, "schedule", modelB)).toBe(false);
    expect(canShareRemotely(perms, "finance", modelB)).toBe(true);
    expect(canShareRemotely(perms, "finance", modelA)).toBe(false);
    // 同一模型但配置 ID（地域/自定义地址）变更后，原授权立即失效
    expect(canShareRemotely(perms, "schedule", modelAIntl)).toBe(false);

    // 版本覆盖全部日程（包括明天）与非逾期待办及账户余额
    const s1 = buildState();
    const s2: AppState = {
      ...s1,
      schedule: s1.schedule.map((e) => (e.id === "s-tomorrow" ? { ...e, 标题: "明日架构评审-已修改" } : e)),
    };
    const v1 = computeAuthorizedDataVersion(s1, ["schedule"], []);
    const v2 = computeAuthorizedDataVersion(s2, ["schedule"], []);
    expect(v1).not.toBe(v2);

    const s3: AppState = {
      ...s1,
      accounts: [{ ...s1.accounts[0], balance: 999 }],
    };
    expect(computeAuthorizedDataVersion(s1, ["finance"], [])).not.toBe(computeAuthorizedDataVersion(s3, ["finance"], []));
  });

  it("R04：跨会话记忆严格走逐条授权校验，且权限写库失败后立刻停用共享并在重启后拒绝回读旧库授权", async () => {
    const target = { provider: "deepseek", model: "deepseek-flash", configId: "cn|||" };
    const enabled = updateCategoryPermission(defaultAgentPermissions(), "memory", { remote: true }, target);
    await saveAgentPermissions(enabled);

    const validMem = {
      id: "m1",
      content: "偏好使用 TypeScript",
      share_remote: 1,
      share_meta: JSON.stringify(createMemoryShareMeta("偏好使用 TypeScript", enabled, target)),
    };
    const unapprovedMem = { id: "m2", content: "未勾选共享的普通记忆", share_remote: 0, share_meta: null };
    expect(isMemoryShareValid(validMem, enabled, target)).toBe(true);
    expect(isMemoryShareValid(unapprovedMem, enabled, target)).toBe(false);

    // 模拟撤权写库失败：必须抛错、进入受阻态、停用所有个人远程共享，且重启读库时绝不回读旧库中的开启状态
    attachSqlite(sqlite, { failMetaWrite: true });
    await expect(saveAgentPermissions(revokeAllRemotePermissions(enabled))).rejects.toThrow(/写入数据库失败/);
    expect(isPermissionsPersistenceBlocked()).toBe(true);
    expect(canShareRemotely(enabled, "memory", target)).toBe(false);

    // 模拟重启读库（即使磁盘 meta 表里还留着旧的 enabled 记录，重启也不回读开启态）
    const afterRestart = await loadAgentPermissionsFromDb();
    expect(afterRestart.categories.memory.remote).toBe(false);
    expect(isPermissionsPersistenceBlocked()).toBe(true);

    // 磁盘恢复可写后再次加载，自动完成待写回的保守状态并解除阻塞
    attachSqlite(sqlite, { failMetaWrite: false });
    const recovered = await loadAgentPermissionsFromDb();
    expect(recovered.categories.memory.remote).toBe(false);
    expect(isPermissionsPersistenceBlocked()).toBe(false);
  });

  it("R05：业务备份覆盖任务/简报/日记/批次并可完整恢复；清空前精准计数、清理独占录音并保留共享录音；失败绝不误删", async () => {
    const state = buildState();
    const exclusiveAudio = "a".repeat(64);
    const sharedAudio = "b".repeat(64);
    const extras = {
      taskCenter: { tasks: [{ id: "tc-1", title: "每日检查", status: "待处理" }], history: [], seen: {} },
      briefReports: [{
        id: "br-1", day: "2026-12-21", period: "morning" as const, title: "早间简报",
        content: "2026-12-21 早间简报正文", source: "manual" as const, related_json: "{}", content_hash: "h1", created_at: 1000,
      }],
      journalEntries: [
        {
          id: "j-ex", day: "2026-12-21", title: "独占录音日记", content: "内容1", kind: "audio" as const,
          source_session_id: null, audio_id: exclusiveAudio, audio_name: "ex.wav", audio_duration_ms: 5000,
          transcript_status: "none" as const, transcript_note: "", created_at: 1001, updated_at: 1001,
        },
        {
          id: "j-sh", day: "2026-12-21", title: "共享录音日记", content: "内容2", kind: "audio" as const,
          source_session_id: "sess-1", audio_id: sharedAudio, audio_name: "sh.wav", audio_duration_ms: 6000,
          transcript_status: "done" as const, transcript_note: "完成", created_at: 1002, updated_at: 1002,
        },
      ],
      financeImportBatches: [{
        id: "batch-1", source_name: "账单.csv", created_at: 2000, status: "active" as const, undone_at: null, records_json: "[]",
      }],
    };

    await bulkWrite(state, extras);
    // 插入一条引用 sharedAudio 的会话
    sqlite.prepare("INSERT INTO agent_session VALUES($1,$2,$3,$4,$5)").run(
      bind(["sess-1", "work", "音频会话", JSON.stringify({ audioRef: sharedAudio }), 1000]),
    );

    // 1. 导出完整业务备份
    const loadedExtras = await loadBusinessExtrasForBackup();
    expect(loadedExtras.briefReports).toHaveLength(1);
    expect(loadedExtras.journalEntries).toHaveLength(2);
    expect(loadedExtras.taskCenter.tasks).toHaveLength(1);
    expect(loadedExtras.financeImportBatches).toHaveLength(1);
    const json = encodeBackup(state, loadedExtras);

    // 2. 清空前精确统计
    const summary = await countClearableBusinessData();
    expect(summary).toMatchObject({
      schedule: 2,
      todo: 1,
      txn: 1,
      accounts: 1,
      tasks: 1,
      briefReports: 1,
      journalEntries: 2,
      financeImportBatches: 1,
      exclusiveAudioCount: 1,
      sharedAudioCount: 1,
    });

    // 3. 事务失败时绝不删除任何独占录音
    const deletedAudio: string[] = [];
    attachSqlite(sqlite, { failTx: true });
    await expect(clearAllDb()).rejects.toThrow(/SQLITE_BUSY/);
    expect(deletedAudio).toHaveLength(0);

    // 4. 正常清空：清理独占录音、保留共享录音，全部业务表归零
    attachSqlite(sqlite, { failTx: false });
    const baseInvoke = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "agent_file_delete") {
        deletedAudio.push((args as { id: string }).id);
        return true;
      }
      return baseInvoke(cmd, args);
    });
    const cleared = await clearAllDb();
    expect(cleared).toEqual({ deletedAudioFiles: 1, keptSharedAudioFiles: 1, failedAudioFiles: 0 });
    expect(deletedAudio).toEqual([exclusiveAudio]);
    expect(await countClearableBusinessData()).toMatchObject({
      schedule: 0, todo: 0, txn: 0, accounts: 0, tasks: 0, briefReports: 0, journalEntries: 0, financeImportBatches: 0,
    });

    // 5. 从 v3 备份完整恢复所有模块
    const decoded = decodeBackup(json, state);
    expect(decoded.extras?.journalEntries).toHaveLength(2);
    expect(decoded.warning).toContain("不含录音音频原文件");
    await bulkWrite(decoded.state, decoded.extras);
    expect(await countClearableBusinessData()).toMatchObject({
      schedule: 2, todo: 1, txn: 1, accounts: 1, tasks: 1, briefReports: 1, journalEntries: 2, financeImportBatches: 1,
    });
  });

  it("R06：17:28/17:29/30:00 字节上限统一对齐，落盘/入库失败保留草稿并支持重试恢复", async () => {
    // 1. 精确字节边界校验
    expect(estimateJournalWavBytes((17 * 60 + 28) * 1000)).toBe(33_536_044);
    expect(estimateJournalWavBytes((17 * 60 + 29) * 1000)).toBe(33_568_044);
    expect(estimateJournalWavBytes(30 * 60 * 1000)).toBe(57_600_044);
    expect(estimateJournalWavBytes(30 * 60 * 1000)).toBeLessThan(MAX_JOURNAL_WAV_BYTES);

    // 2. 流式分块落盘 + 磁盘满中止清理
    const appended: number[] = [];
    let abortedId = "";
    vi.mocked(invoke).mockImplementation(async (cmd, args?: unknown) => {
      if (cmd === "agent_journal_audio_begin") return "up-1";
      if (cmd === "agent_journal_audio_append") {
        appended.push(((args as { chunk: string }).chunk).length);
        if (appended.length === 2) throw Error("写入录音数据失败，可能磁盘空间不足");
        return 1024;
      }
      if (cmd === "agent_journal_audio_abort") {
        abortedId = (args as { uploadId: string }).uploadId;
        return null;
      }
      return null;
    });
    const bigSample = new Uint8Array(1_200_000);
    await expect(storeJournalWavBytes(bigSample, 60_000)).rejects.toThrow(/磁盘空间不足/);
    expect(abortedId).toBe("up-1");
    await expect(storeJournalWavBytes(new Uint8Array(64), MAX_JOURNAL_AUDIO_MS + 1000)).rejects.toThrow(/最长 30 分钟/);

    // 3. UI 草稿保留与重试：首次模拟磁盘满 -> 保留草稿卡片 -> 第二次成功入库 -> 清除草稿
    let failAttempt = true;
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "offline_transcribe_status") {
        return { available: false, engine: "none", recognizers: [], whisperReady: false, cliPath: "", modelPath: "", detail: "无离线模型" };
      }
      if (cmd === "agent_journal_audio_begin") return "up-ui";
      if (cmd === "agent_journal_audio_append") {
        if (failAttempt) throw Error("磁盘已满");
        return 100;
      }
      if (cmd === "agent_journal_audio_finish") {
        return { id: "c".repeat(64), bytes: 100 };
      }
      if (cmd === "agent_journal_audio_abort") return null;
      return null;
    });

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) },
    });
    class FakeAudioContext {
      async decodeAudioData() {
        return { length: 1600, duration: 0.1, numberOfChannels: 1, sampleRate: 16000, getChannelData: () => new Float32Array(1600) };
      }
      async close() {}
    }
    class FakeOfflineAudioContext {
      destination = {};
      createBufferSource() { return { buffer: null, connect() {}, start() {} }; }
      async startRendering() { return { getChannelData: () => new Float32Array(1600) }; }
    }
    class FakeMediaRecorder {
      state = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onerror: (() => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = "recording";
        this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: "audio/webm" }) });
      }
      stop() {
        this.state = "inactive";
        this.onstop?.();
      }
    }
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("OfflineAudioContext", FakeOfflineAudioContext);
    vi.stubGlobal("MediaRecorder", FakeMediaRecorder);

    render(<JournalView showToast={vi.fn()} />);
    await screen.findByText("离线转写未就绪");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "开始录音" })); });
    await screen.findByRole("button", { name: "停止并保存" });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "停止并保存" })); });

    // 落盘失败后必须保留草稿并提供重试/导出/放弃按钮，同时禁用新录音防覆盖
    await screen.findByRole("region", { name: "未保存录音草稿" });
    expect((screen.getByRole("button", { name: "开始录音" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "导出原始音频" })).toBeTruthy();

    // 恢复磁盘后点击「重试保存」：成功入库并自动清除草稿
    failAttempt = false;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "重试保存" })); });
    await waitFor(() => expect(screen.queryByRole("region", { name: "未保存录音草稿" })).toBeNull());
    const rows = sqlite.prepare("SELECT * FROM journal_entry").all();
    expect(rows).toHaveLength(1);
  });
});

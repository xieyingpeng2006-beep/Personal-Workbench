import { changeTodo } from "../lib/todoTiming";
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AppState, ScheduleEvent, TodoItem, Txn, Account, TodoStatus,
  RecordInput, AccountInput, todayStr, addDays,
} from "../lib/types";
import { LS_KEY, newId } from "../lib/constants";
import { planAgentMutation } from "../lib/agentMutations";
import { removeRecordState, restoreUndo } from "../lib/recordChanges";
import { toolPreview, type UndoPayload } from "../lib/tools";
import { decodeBackup, encodeBackup, type BusinessBackupExtras } from "../lib/backup";
import { previewLegacyRepair } from "../lib/legacyRepair";
import {
  initDb, loadAllFromDb, bulkWrite, saveSettingsToDb, hasStoredState, appendRecords, clearAllDb, commitStateChange,
  upsertSchedule, deleteSchedule, upsertTodo, deleteTodo, upsertTxn, deleteTxn, upsertAccount, deleteAccount,
  commitFinanceImportBatch, undoFinanceImportBatch, type FinanceImportBatch,
} from "../lib/db";

function seedExamples(): AppState {
  const t = todayStr();
  const y = addDays(t, -1);
  const nextDay = addDays(t, 1);
  return {
    schedule: [
      { id: "ex-s1", 标题: "软件工程实践课堂答辩", 日期: t, 开始时间: "09:00", 结束时间: "10:00", 全天: false, 地点: "实验楼 B302", 备注: "重叠日程 1（09:00-10:00）", remind: true },
      { id: "ex-s2", 标题: "代码走查与架构答疑", 日期: t, 开始时间: "09:30", 结束时间: "10:30", 全天: false, 地点: "线上会议", 备注: "重叠日程 2（09:30-10:30，24h 页并列）", remind: false },
      { id: "ex-s3", 标题: "需求与测试复盘评审", 日期: t, 开始时间: "14:00", 结束时间: "15:00", 全天: false, 地点: "研讨室 A", 备注: "", remind: false },
      { id: "ex-s4", 标题: "个人工作台结课演示日", 日期: t, 开始时间: "", 结束时间: "", 全天: true, 地点: "计算机工程学院", 备注: "全天独立区演示项", remind: false },
      { id: "ex-s5", 标题: "项目文档与代码归档整理", 日期: nextDay, 开始时间: "10:00", 结束时间: "11:00", 全天: false, 地点: "图书馆研讨室", 备注: "", remind: false },
    ],
    todo: [
      { id: "ex-t1", 标题: "核对一对一答辩演示重点（日程/音乐/Agent）", 优先级: "P0", 截止日期: t, 状态: "待办", 备注: "今日聚焦演示项", parent_id: "", focus: true },
      { id: "ex-t2", 标题: "整理阶段④测试日志与边界用例归档", 优先级: "P1", 截止日期: y, 状态: "待办", 备注: "昨日逾期待办", parent_id: "", focus: false },
      { id: "ex-t3", 标题: "完成课程设计结课演示准备", 优先级: "P1", 截止日期: t, 状态: "进行中", 备注: "P1 父待办", parent_id: "", focus: false },
      { id: "ex-t3-1", 标题: "梳理 SQLite 单连接事务与 Work 防线要点", 优先级: "P2", 截止日期: t, 状态: "待办", 备注: "P2 子待办", parent_id: "ex-t3", focus: false },
    ],
    txn: [
      { id: "ex-f1", 类型: "收入", 金额: 300, 分类: "兼职", 账户: "饭卡", 日期: t, 备注: "本月课程演示收入 ¥300" },
      { id: "ex-f2", 类型: "支出", 金额: 50, 分类: "吃饭", 账户: "饭卡", 日期: t, 备注: "本月课程演示支出 ¥50（占预算 25%）" },
    ],
    accounts: [
      { id: "acc-1", name: "饭卡", type: "现金", balance: 250, archived: false },
      { id: "acc-2", name: "招行储蓄卡", type: "借记卡", balance: 5000, archived: false },
      { id: "acc-3", name: "支付宝", type: "电子钱包", balance: 420, archived: false },
      { id: "acc-4", name: "微信", type: "电子钱包", balance: 310, archived: false },
    ],
    settings: { budget: 200, reduceTransparency: false, taskFile: "" },
  };
}

function loadState(): AppState {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const d = JSON.parse(raw);
      if (d && (d.schedule || d.todo || d.txn)) {
        return {
          schedule: (d.schedule || []).map((x: ScheduleEvent) => ({ ...x, remind: !!x.remind })),
          todo: (d.todo || []).map((x: TodoItem) => ({ ...x, parent_id: x.parent_id ?? "", focus: !!x.focus })),
          txn: d.txn || [],
          accounts: d.accounts || [],
          settings: { budget: 5000, reduceTransparency: false, taskFile: "", ...(d.settings || {}) },
        };
      }
    }
  } catch {
    /* ignore */
  }
  return seedExamples();
}

export interface Toast {
  msg: string;
  undo?: () => void;
}

/**
 * 应用核心业务逻辑：数据状态、持久化（localStorage + SQLite）、CRUD、预算、账户、toast。
 */
export function useAppState() {
  const [state, setState] = useState<AppState>(loadState);
  const [toast, setToast] = useState<Toast | null>(null);
  const [initializing, setInitializing] = useState(true);
  const toastTimer = useRef<number | null>(null);

  const stateRef = useRef(state);
  const initialization = useRef<Promise<void> | null>(null);
  const writeQueue = useRef<Promise<unknown>>(Promise.resolve());
  const clearing = useRef(false);

  const showToast = useCallback((msg: string, undo?: () => void) => {
    setToast({ msg, undo });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), undo ? 5000 : 2400);
  }, []);

  const commit = useCallback((next: AppState) => {
    stateRef.current = next;
    setState(next);
    // SQLite is authoritative. A cache failure does not undo a committed DB write.
    try { localStorage.setItem(LS_KEY, JSON.stringify(next)); }
    catch (error) { console.error("[cache] 写入失败:", error); }
  }, []);

  useEffect(() => {
    if (!initialization.current) {
      initialization.current = (async () => {
        if (!await initDb()) throw new Error("SQLite 初始化失败，未保存更改");
        const data = await loadAllFromDb();
        // Empty data is valid after clearing; accounts/settings also count as existing data.
        if (await hasStoredState() || data.schedule.length || data.todo.length || data.txn.length || data.accounts.length) {
          commit(data);
        } else {
          await bulkWrite(stateRef.current);
          commit(stateRef.current);
        }
        try {
          await invoke("save_snapshot", { date: todayStr(), json: JSON.stringify({ ...stateRef.current, exportedAt: new Date().toISOString() }) });
        } catch (error) { showToast("数据已加载，备份快照失败：" + String(error)); }
      })();
      void initialization.current.catch((error) => showToast("初始化失败：" + String(error)));
    }
    let active = true;
    const settled = () => { if (active) setInitializing(false); };
    void initialization.current.then(settled, settled);
    return () => { active = false; };
  }, [commit, showToast]);

  useEffect(() => {
    document.body.classList.toggle("reduce-transparency", !!state.settings.reduceTransparency);
  }, [state.settings.reduceTransparency]);

  // Serialize mutations so each reads the latest committed state. The queue
  // survives a rejected write, while callers can await and handle that rejection.
  const mutate = useCallback(<T,>(operation: () => Promise<T>): Promise<T> => {
    if (clearing.current) {
      const task = Promise.reject<T>(new Error("正在清空数据，请等待界面刷新"));
      void task.catch((error) => showToast("保存失败：" + String(error)));
      return task;
    }
    const task = writeQueue.current.then(async () => {
      if (!initialization.current) throw new Error("数据库正在初始化，请稍后重试");
      await initialization.current;
      return operation();
    });
    writeQueue.current = task.catch(() => {});
    void task.catch((error) => showToast("保存失败：" + String(error)));
    return task;
  }, [showToast]);

  const persistUpsert = (kind: "schedule" | "todo" | "txn", rec: ScheduleEvent | TodoItem | Txn) => {
    if (kind === "schedule") return upsertSchedule(rec as ScheduleEvent);
    if (kind === "todo") return upsertTodo(rec as TodoItem);
    return upsertTxn(rec as Txn);
  };
  const persistDelete = (kind: "schedule" | "todo" | "txn", id: string) => {
    if (kind === "schedule") return deleteSchedule(id);
    if (kind === "todo") return deleteTodo(id);
    return deleteTxn(id);
  };

  const createRecord = useCallback((kind: "schedule" | "todo" | "txn", obj: RecordInput) => mutate(async () => {
    const rec = { ...obj, id: newId() } as ScheduleEvent | TodoItem | Txn;
    await persistUpsert(kind, rec);
    const s = stateRef.current;
    commit({ ...s, [kind]: [rec, ...s[kind]] } as AppState);
    return rec.id;
  }), [commit, mutate]);

  const updateRecord = useCallback((kind: "schedule" | "todo" | "txn", id: string, patch: object) => mutate(async () => {
    const s = stateRef.current;
    const found = s[kind].find((x) => x.id === id);
    if (!found) throw new Error("记录不存在");
    const updated = { ...found, ...patch } as ScheduleEvent | TodoItem | Txn;
    if (kind === "todo") {
      const { next, successor } = changeTodo(s, updated as TodoItem);
      if (successor) await commitStateChange(s, next);
      else await upsertTodo(updated as TodoItem);
      commit(next);
      return;
    }
    await persistUpsert(kind, updated);
    commit({ ...s, [kind]: s[kind].map((x) => x.id === id ? updated : x) } as AppState);
  }), [commit, mutate]);

  const removeRecord = useCallback((kind: "schedule" | "todo" | "txn", id: string) => mutate(async () => {
    const s = stateRef.current;
    const removed = s[kind].find((x) => x.id === id);
    if (!removed) throw new Error("记录不存在");
    await persistDelete(kind, id);
    const children = kind === "todo" ? s.todo.filter(item => item.parent_id === id).map(item => item.id) : [];
    commit(removeRecordState(s, kind, id));
    showToast("已删除，可撤销", () => {
      void mutate(async () => {
        const current = stateRef.current;
        const next = restoreUndo(current, { kind, op: "restore", id, before: { ...removed }, children });
        await commitStateChange(current, next);
        commit(next);
      });
    });
  }), [commit, mutate, showToast]);

  const runAgentAction = useCallback((name: string, args: Record<string, unknown>) => mutate(async () => {
    const previous = stateRef.current;
    const planned = planAgentMutation(previous, name, args);
    if (!planned.undo_payload) return { result: planned.result, undo_payload: null };
    const actionId = newId();
    await commitStateChange(previous, planned.next, {
      id: actionId, tool: name, level: "L2", args_json: JSON.stringify(args), preview: toolPreview(name, args),
      undo_payload: JSON.stringify(planned.undo_payload), status: "executed", created_at: Date.now(), executed_at: Date.now(), undone_at: null,
    });
    commit(planned.next);
    return { result: planned.result, undo_payload: planned.undo_payload, actionId };
  }), [commit, mutate]);

  const undoAgentAction = useCallback((payload: UndoPayload, actionId: string) => mutate(async () => {
    const previous = stateRef.current, next = restoreUndo(previous, payload);
    await commitStateChange(previous, next, undefined, actionId);
    commit(next);
  }), [commit, mutate]);

  const toggleTodo = useCallback((id: string) => mutate(async () => {
    const s = stateRef.current;
    const cur = s.todo.find((x) => x.id === id);
    if (!cur) throw new Error("待办不存在");
    const status: TodoStatus = cur.状态 === "已完成" ? "待办" : "已完成";
    const updated = { ...cur, 状态: status };
    const { next, successor } = changeTodo(s, updated);
    if (successor) await commitStateChange(s, next);
    else await upsertTodo(updated);
    commit(next);
  }), [commit, mutate]);

  const setTodoStatus = useCallback((id: string, status: TodoStatus) => updateRecord("todo", id, { 状态: status }), [updateRecord]);
  const moveEvent = useCallback((id: string, newDate: string) => updateRecord("schedule", id, { 日期: newDate }), [updateRecord]);

  const toggleFocus = useCallback((id: string) => mutate(async () => {
    const s = stateRef.current;
    const cur = s.todo.find((x) => x.id === id);
    if (!cur) throw new Error("待办不存在");
    await upsertTodo({ ...cur, focus: !cur.focus });
    commit({ ...s, todo: s.todo.map((x) => x.id === id ? { ...x, focus: !cur.focus } : x) });
  }), [commit, mutate]);

  const createAccount = useCallback((a: AccountInput) => mutate(async () => {
    const rec = { ...a, id: newId() } as Account;
    await upsertAccount(rec);
    commit({ ...stateRef.current, accounts: [rec, ...stateRef.current.accounts] });
  }), [commit, mutate]);

  const updateAccount = useCallback((id: string, patch: object) => mutate(async () => {
    const s = stateRef.current;
    const found = s.accounts.find((x) => x.id === id);
    if (!found) throw new Error("账户不存在");
    const updated = { ...found, ...patch };
    await upsertAccount(updated);
    commit({ ...s, accounts: s.accounts.map((x) => x.id === id ? updated : x) });
  }), [commit, mutate]);

  const removeAccount = useCallback((id: string) => mutate(async () => {
    await deleteAccount(id);
    commit({ ...stateRef.current, accounts: stateRef.current.accounts.filter((x) => x.id !== id) });
  }), [commit, mutate]);

  const setBudget = useCallback((v: number) => mutate(async () => {
    const s = stateRef.current;
    const settings = { ...s.settings, budget: v };
    await saveSettingsToDb(settings);
    commit({ ...s, settings });
  }), [commit, mutate]);

  const setTaskFile = useCallback((taskFile: string) => mutate(async () => {
    const state = stateRef.current;
    const settings = { ...state.settings, taskFile };
    await saveSettingsToDb(settings);
    commit({ ...state, settings });
  }), [commit, mutate]);

  const changeTransparency = useCallback((value?: boolean) => mutate(async () => {
    const s = stateRef.current;
    const settings = { ...s.settings, reduceTransparency: value ?? !s.settings.reduceTransparency };
    await saveSettingsToDb(settings);
    commit({ ...s, settings });
  }), [commit, mutate]);
  const toggleReduce = useCallback(() => changeTransparency(), [changeTransparency]);

  const importRecords = useCallback((records: { kind: "schedule" | "todo" | "txn"; input: RecordInput }[]) => mutate(async () => {
    const batch: { schedule: ScheduleEvent[]; todo: TodoItem[]; txn: Txn[] } = { schedule: [], todo: [], txn: [] };
    for (const { kind, input } of records) {
      const record = { ...input, id: newId() };
      if (kind === "schedule") batch.schedule.push(record as ScheduleEvent);
      else if (kind === "todo") batch.todo.push(record as TodoItem);
      else batch.txn.push(record as Txn);
    }
    await appendRecords(batch);
    const s = stateRef.current;
    commit({ ...s, schedule: [...batch.schedule, ...s.schedule], todo: [...batch.todo, ...s.todo], txn: [...batch.txn, ...s.txn] });
  }), [commit, mutate]);

  const commitCsvImport = useCallback((txnsInput: import("../lib/types").TxnInput[], newAccountsInput: AccountInput[], sourceName: string): Promise<FinanceImportBatch> => mutate(async () => {
    const txns: Txn[] = txnsInput.map((input) => ({ ...input, id: newId() }));
    const newAccounts: Account[] = newAccountsInput.map((input) => ({ ...input, id: newId() }));
    const batch = await commitFinanceImportBatch(txns, newAccounts, sourceName);
    const s = stateRef.current;
    commit({ ...s, accounts: [...newAccounts, ...s.accounts], txn: [...txns, ...s.txn] });
    return batch;
  }), [commit, mutate]);

  const undoCsvImportBatch = useCallback((
    batchId: string,
    deleteTxnIds: string[],
    confirmedSnapshots?: Txn[],
    expected?: { expectedAbsentIds?: string[]; expectedModifiedSnapshots?: Txn[] },
  ) => mutate(async () => {
    const unique = new Set(deleteTxnIds);
    await undoFinanceImportBatch(
      batchId,
      [...unique],
      confirmedSnapshots || expected
        ? { ...(confirmedSnapshots ? { confirmedSnapshots } : {}), ...(expected ?? {}) }
        : undefined,
    );
    const s = stateRef.current;
    commit({ ...s, txn: s.txn.filter((t) => !unique.has(t.id)) });
  }), [commit, mutate]);

  const clearData = useCallback(() => {
    const task = mutate(async () => {
      const result = await clearAllDb();
      commit({ ...stateRef.current, schedule: [], todo: [], txn: [], accounts: [] });
      if (result?.failedAudioFiles) {
        // 清空的数据库提交已经成功，提示失败也不能阻断空状态提交和随后的刷新。
        try {
          window.alert("业务记录已清空。仍有 " + result.failedAudioFiles + " 个录音未能清理，可在设置中重试。");
        } catch { /* ignore */ }
      }
    });
    clearing.current = true;
    // Successful clearing is followed by a reload. Block new writes until then.
    void task.catch(() => { clearing.current = false; });
    return task;
  }, [commit, mutate]);

  const restoreBackup = useCallback((candidate: AppState, extras?: BusinessBackupExtras) => mutate(async () => {
    const decoded = decodeBackup(encodeBackup(candidate, extras), stateRef.current);
    await bulkWrite(decoded.state, decoded.extras);
    commit(decoded.state);
    showToast(decoded.extras ? "完整业务备份已恢复" : "业务备份已恢复");
  }), [commit, mutate, showToast]);

  const repairLegacyData = useCallback((expected: AppState) => mutate(async () => {
    if (stateRef.current !== expected) throw Error("数据已变化，请重新检查后再修复");
    const preview = previewLegacyRepair(expected);
    if (!preview.changes.length) return;
    await commitStateChange(expected, preview.next);
    commit(preview.next);
    showToast(`已修复 ${preview.changes.length} 处旧数据格式`);
  }), [commit, mutate, showToast]);

  return {
    state, toast, setToast, showToast, repairLegacyData, initializing,
    createRecord, updateRecord, removeRecord,
    toggleTodo, setTodoStatus, moveEvent, toggleFocus,
    createAccount, updateAccount, removeAccount,
    setBudget, setTaskFile, toggleReduce, changeTransparency, importRecords, commitCsvImport, undoCsvImportBatch, clearData, runAgentAction, undoAgentAction, restoreBackup,
  };
}

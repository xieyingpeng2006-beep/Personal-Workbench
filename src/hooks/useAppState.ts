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
import { decodeBackup, encodeBackup } from "../lib/backup";
import { previewLegacyRepair } from "../lib/legacyRepair";
import {
  initDb, loadAllFromDb, bulkWrite, saveSettingsToDb, hasStoredState, appendRecords, clearAllDb, commitStateChange,
  upsertSchedule, deleteSchedule, upsertTodo, deleteTodo, upsertTxn, deleteTxn, upsertAccount, deleteAccount,
} from "../lib/db";

function seedExamples(): AppState {
  const t = todayStr();
  const y = addDays(t, -1);
  return {
    schedule: [
      { id: "ex-s1", 标题: "项目评审会", 日期: t, 开始时间: "10:00", 结束时间: "11:00", 全天: false, 地点: "线上会议", 备注: "", remind: false },
      { id: "ex-s2", 标题: "周会", 日期: t, 开始时间: "15:00", 结束时间: "15:30", 全天: false, 地点: "会议室 A", 备注: "", remind: false },
    ],
    todo: [
      { id: "ex-t1", 标题: "交房租", 优先级: "P0", 截止日期: y, 状态: "待办", 备注: "逾期示例", parent_id: "", focus: true },
      { id: "ex-t2", 标题: "写本周周报", 优先级: "P1", 截止日期: t, 状态: "待办", 备注: "", parent_id: "", focus: true },
      { id: "ex-t3", 标题: "预约牙科检查", 优先级: "P2", 截止日期: t, 状态: "进行中", 备注: "", parent_id: "", focus: false },
      { id: "ex-t3-1", 标题: "查保险公司报销范围", 优先级: "P3", 截止日期: "", 状态: "待办", 备注: "", parent_id: "ex-t3", focus: false },
    ],
    txn: [
      { id: "ex-f1", 类型: "收入", 金额: 12000, 分类: "工资", 账户: "借记卡", 日期: t, 备注: "本月工资" },
      { id: "ex-f2", 类型: "支出", 金额: 32, 分类: "吃饭", 账户: "微信", 日期: t, 备注: "午饭" },
      { id: "ex-f3", 类型: "支出", 金额: 158, 分类: "购物", 账户: "支付宝", 日期: y, 备注: "生活用品" },
    ],
    accounts: [
      { id: "acc-1", name: "现金", type: "现金", balance: 500, archived: false },
      { id: "acc-2", name: "借记卡", type: "借记卡", balance: 8000, archived: false },
      { id: "acc-3", name: "信用卡", type: "信用卡", balance: -1200, archived: false },
      { id: "acc-4", name: "微信", type: "电子钱包", balance: 320, archived: false },
      { id: "acc-5", name: "支付宝", type: "电子钱包", balance: 600, archived: false },
    ],
    settings: { budget: 5000, reduceTransparency: false, taskFile: "" },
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
    await upsertTodo({ ...cur, 状态: status });
    commit({ ...s, todo: s.todo.map((x) => x.id === id ? { ...x, 状态: status } : x) });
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

  const clearData = useCallback(() => {
    const task = mutate(async () => {
      await clearAllDb();
      commit({ ...stateRef.current, schedule: [], todo: [], txn: [], accounts: [] });
    });
    clearing.current = true;
    // Successful clearing is followed by a reload. Block new writes until then.
    void task.catch(() => { clearing.current = false; });
    return task;
  }, [commit, mutate]);

  const restoreBackup = useCallback((candidate: AppState) => mutate(async () => {
    const next = decodeBackup(encodeBackup(candidate), stateRef.current).state;
    await bulkWrite(next);
    commit(next);
    showToast("业务备份已恢复");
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
    setBudget, setTaskFile, toggleReduce, changeTransparency, importRecords, clearData, runAgentAction, undoAgentAction, restoreBackup,
  };
}

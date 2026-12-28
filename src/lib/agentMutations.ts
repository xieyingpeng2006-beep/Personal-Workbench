import { changeTodo } from "./todoTiming";
import { transactionAccounts } from "./finance";
import { newId } from "./constants";
import { removeRecordState } from "./recordChanges";
import { todayStr, type AppState, type Priority, type TxnKind } from "./types";
import type { UndoPayload } from "./tools";
import { normalizeDate, validTime } from "./validation";

export interface ToolExecution {
  result: string;
  receipt?: string;
  undo_payload: UndoPayload | null;
  actionId?: string;
}
export function matchingAgentTodos(state: AppState, title: string, id: unknown, onlyOpen: boolean) {
  return state.todo.filter(row => row.标题 === title && (id === undefined || row.id === id)
    && (!onlyOpen || row.状态 === "待办" || row.状态 === "进行中"));
}

export function planAgentMutation(
  state: AppState,
  name: string,
  args: Record<string, unknown>,
): ToolExecution & { next: AppState } {
  const text = (key: string) => String(args[key] ?? "").trim();
  const title = text("标题");
  const targetTodo = (onlyOpen: boolean) => {
    const matches = matchingAgentTodos(state, title, args.id, onlyOpen);
    if (matches.length > 1) throw Error(`有 ${matches.length} 条待办名为「${title}」，请先查询待办，再指定其中一条的 ID。`);
    return matches[0];
  };
  const rawAmount = args.金额;
  const amount = typeof rawAmount === "number" || (typeof rawAmount === "string" && rawAmount.trim())
    ? Number(rawAmount) : NaN;
  let next = state,
    undo: UndoPayload | null = null,
    result = "";
  switch (name) {
    case "create_todo": {
      if (!title) throw Error("待办标题不能为空");
      const priority = (text("优先级") || "P2") as Priority;
      if (!["P0", "P1", "P2", "P3"].includes(priority))
        throw Error("优先级无效");
      const id = newId();
      const due = text("截止日期");
      next = {
        ...state,
        todo: [
          {
            id,
            标题: title,
            优先级: priority,
            截止日期: due ? normalizeDate(due) : "",
            状态: "待办",
            备注: "",
            parent_id: "",
            focus: false,
          },
          ...state.todo,
        ],
      };
      undo = { kind: "todo", op: "create", id };
      result = "已创建待办";
      break;
    }
    case "complete_todo": {
      const item = targetTodo(true);
      if (!item)
        return {
          next,
          result: `未找到「${title}」或已完成`,
          undo_payload: null,
        };
      const change = changeTodo(state, { ...item, 状态: "已完成" });
      next = change.next;
      undo = {
        kind: "todo",
        op: "update",
        id: item.id,
        before: { 状态: item.状态 },
        ...(change.successor ? { successor: change.successor } : {}),
      };
      result = `已完成「${title}」`;
      break;
    }
    case "delete_todo": {
      const item = targetTodo(false);
      if (!item)
        return { next, result: `未找到「${title}」`, undo_payload: null };
      next = removeRecordState(state, "todo", item.id);
      undo = {
        kind: "todo",
        op: "restore",
        id: item.id,
        before: { ...item },
        children: state.todo
          .filter((row) => row.parent_id === item.id)
          .map((row) => row.id),
      };
      result = `已删除待办「${title}」，子任务已保留`;
      break;
    }
    case "create_schedule": {
      if (!title) throw Error("日程标题不能为空");
      if (text("开始时间") && !validTime(text("开始时间")))
        throw Error("日程开始时间无效");
      if (text("结束时间") && (!text("开始时间") || !validTime(text("结束时间"))))
        throw Error("请提供有效的日程开始和结束时间");
      if (args.全天 !== undefined && typeof args.全天 !== "boolean") throw Error("全天标记无效");
      if (args.全天 && (text("开始时间") || text("结束时间"))) throw Error("全天日程不能同时指定时段");
      const id = newId();
      next = {
        ...state,
        schedule: [
          {
            id,
            标题: title,
            日期: normalizeDate(text("日期") || todayStr()),
            开始时间: text("开始时间"),
            结束时间: text("结束时间"),
            全天: args.全天 === true,
            地点: text("地点"),
            备注: "",
            remind: false,
          },
          ...state.schedule,
        ],
      };
      undo = { kind: "schedule", op: "create", id };
      result = "已创建日程";
      break;
    }
    case "add_txn": {
      const kind = (text("类型") || "支出") as TxnKind;
      if (
        !["收入", "支出"].includes(kind) ||
        !Number.isFinite(amount) ||
        amount <= 0
      )
        throw Error("交易类型或金额无效");
      const accounts = transactionAccounts(state.accounts);
      const account = text("账户") || accounts[0];
      if (!account || !accounts.includes(account)) throw Error("请选择账本中的可用账户");
      const id = newId();
      next = {
        ...state,
        txn: [
          {
            id,
            类型: kind,
            金额: amount,
            分类: text("分类") || "其他",
            账户: account,
            日期: normalizeDate(text("日期") || todayStr()),
            备注: text("备注"),
          },
          ...state.txn,
        ],
      };
      undo = { kind: "txn", op: "create", id };
      result = "已记账";
      break;
    }
    case "set_budget":
      if (!Number.isFinite(amount) || amount < 0)
        throw Error("预算必须为非负有限金额");
      next = { ...state, settings: { ...state.settings, budget: amount } };
      undo = {
        kind: "settings",
        op: "update",
        id: "budget",
        before: { budget: state.settings.budget },
      };
      result = `已设置本月预算 ¥${amount}`;
      break;
    default:
      throw Error("不支持的写入操作");
  }
  return { next, result, undo_payload: undo };
}

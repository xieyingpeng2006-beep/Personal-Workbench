import { newId } from "./constants";
import { removeRecordState } from "./recordChanges";
import { todayStr, type AppState, type Priority, type TxnKind } from "./types";
import type { UndoPayload } from "./tools";
import { normalizeDate, validTime } from "./validation";

export interface ToolExecution {
  result: string;
  undo_payload: UndoPayload | null;
  actionId?: string;
}
export function planAgentMutation(
  state: AppState,
  name: string,
  args: Record<string, unknown>,
): ToolExecution & { next: AppState } {
  const text = (key: string) => String(args[key] ?? "").trim();
  const title = text("标题");
  const amount = Number(args.金额);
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
      const item = state.todo.find(
        (row) => row.标题 === title && row.状态 !== "已完成",
      );
      if (!item)
        return {
          next,
          result: `未找到「${title}」或已完成`,
          undo_payload: null,
        };
      next = {
        ...state,
        todo: state.todo.map((row) =>
          row.id === item.id ? { ...row, 状态: "已完成" } : row,
        ),
      };
      undo = {
        kind: "todo",
        op: "update",
        id: item.id,
        before: { 状态: item.状态 },
      };
      result = `已完成「${title}」`;
      break;
    }
    case "delete_todo": {
      const item = state.todo.find((row) => row.标题 === title);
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
      const id = newId();
      next = {
        ...state,
        schedule: [
          {
            id,
            标题: title,
            日期: normalizeDate(text("日期") || todayStr()),
            开始时间: text("开始时间"),
            结束时间: "",
            全天: false,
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
      const id = newId();
      next = {
        ...state,
        txn: [
          {
            id,
            类型: kind,
            金额: amount,
            分类: text("分类") || "其他",
            账户: "现金",
            日期: todayStr(),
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

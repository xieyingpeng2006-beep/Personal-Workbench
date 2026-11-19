import { listSessionMemory, saveMemory } from "./db";
import { addDays, money, monthStr, todayStr, type AppState } from "./types";
import type { ToolExecution } from "./agentMutations";
import type { AgentMode } from "./agentWork";
import { normalizeDate } from "./validation";

export function freeSlots(
  state: AppState,
  day: string,
  duration = 60,
): string[] {
  day = normalizeDate(day);
  if (!Number.isFinite(duration) || duration <= 0 || duration > 1440)
    throw Error("时长需为 1–1440 分钟");
  const minutes = (value: string) => {
    const [hour, minute] = value.split(":").map(Number);
    return hour * 60 + minute;
  };
  const busy = state.schedule.flatMap((item) => {
    if (item.日期 !== day && item.日期 !== addDays(day, -1)) return [];
    if (item.全天) return item.日期 === day ? [[0, 1440]] : [];
    if (!item.开始时间) return [];
    let start = minutes(item.开始时间),
      end = item.结束时间 ? minutes(item.结束时间) : start + 60;
    if (end <= start) end += 1440;
    if (item.日期 !== day) {
      start -= 1440;
      end -= 1440;
    }
    return [[start, end]];
  });
  return Array.from({ length: 12 }, (_, i) => 9 + i)
    .filter(
      (hour) =>
        hour * 60 + duration <= 21 * 60 &&
        !busy.some(
          ([start, end]) => hour * 60 < end && hour * 60 + duration > start,
        ),
    )
    .map((hour) => `${String(hour).padStart(2, "0")}:00`);
}

export async function executeAgentQuery(
  state: AppState,
  name: string,
  args: Record<string, unknown>,
  mode: AgentMode,
  sessionId: string,
): Promise<ToolExecution> {
  let result: string;
  switch (name) {
    case "query_todo":
      result =
        state.todo
          .filter(
            (item) =>
              !args.status ||
              args.status === "全部" ||
              item.状态 === args.status,
          )
          .map(
            (item) =>
              `- ${item.标题}（${item.优先级}/${item.状态}${item.截止日期 ? "，截止" + item.截止日期 : ""}）`,
          )
          .join("\n") || "无待办";
      break;
    case "query_schedule":
      result =
        state.schedule
          .filter((item) =>
            args.date ? item.日期 === args.date : item.日期 >= todayStr(),
          )
          .sort((a, b) => a.日期.localeCompare(b.日期))
          .slice(0, 20)
          .map(
            (item) =>
              `- ${item.日期} ${item.开始时间 || ""} ${item.标题}${item.地点 ? " @" + item.地点 : ""}`,
          )
          .join("\n") || "无日程";
      break;
    case "get_budget_status": {
      const rows = state.txn.filter(
        (item) => item.日期.slice(0, 7) === monthStr(),
      );
      const sum = (kind: string) =>
        rows
          .filter((item) => item.类型 === kind)
          .reduce((total, item) => total + item.金额, 0);
      const budget = state.settings.budget,
        expense = sum("支出");
      result = `本月收入 ${money(sum("收入"))}，支出 ${money(expense)}，预算 ${money(budget)}（已用 ${budget ? Math.round((expense / budget) * 100) : 0}%，剩余 ${money(budget - expense)}）`;
      break;
    }
    case "find_free_slot": {
      const day = String(args.日期 || todayStr());
      result = `${day} 可用的候选时段：${freeSlots(state, day, Number(args.时长分钟 ?? 60)).join("、") || "无满足时长的空闲时段"}`;
      break;
    }
    case "search_memory": {
      const keyword = String(args.关键词 ?? "").trim();
      const rows = await listSessionMemory(mode, sessionId, true);
      result =
        (keyword
          ? rows.filter((item) => item.content.includes(keyword))
          : rows.slice(0, 5)
        )
          .map((item) => `- ${item.content}`)
          .join("\n") || "无相关记忆";
      break;
    }
    case "save_memory": {
      const content = String(args.内容 ?? "").trim();
      if (content) await saveMemory(content, mode, sessionId);
      result = content ? "已记住" : "内容为空";
      break;
    }
    default:
      throw Error("未知工具：" + name);
  }
  return { result, undo_payload: null };
}

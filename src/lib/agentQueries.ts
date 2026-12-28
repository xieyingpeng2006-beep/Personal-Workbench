import { listSessionMemory, saveMemory } from "./db";
import { addDays, money, monthStr, todayStr, type AppState } from "./types";
import { todoLocation } from "./todoTiming";
import type { ToolExecution } from "./agentMutations";
import type { AgentMode } from "./agentWork";
import { normalizeDate } from "./validation";
import { reviewSummary } from "./reviewPrompt";
import { allowedReviewCategories, isMemoryShareValid, isToolAllowed, type AgentPermissions, type RemoteTarget } from "./agentPermissions";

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

export interface QueryPermissionContext {
  permissions: AgentPermissions;
  local: boolean;
  target?: RemoteTarget;
  profileMemoryEnabled?: boolean;
}

export async function executeAgentQuery(
  state: AppState,
  name: string,
  args: Record<string, unknown>,
  mode: AgentMode,
  sessionId: string,
  language?: "en" | "zh",
  permissionContext?: QueryPermissionContext,
): Promise<ToolExecution> {
  if (permissionContext) {
    const check = isToolAllowed(
      name,
      permissionContext.permissions,
      permissionContext.local,
      permissionContext.target,
      permissionContext.profileMemoryEnabled ?? true,
    );
    if (!check.allowed) {
      return { result: check.reason || "当前权限配置不允许执行此查询", undo_payload: null };
    }
  }
  const english = language === "en";
  const englishStatus: Record<string, string> = { 待办: "pending", 进行中: "in progress", 已完成: "done", 已取消: "cancelled" };
  let result: string;
  switch (name) {
    case "get_review_summary": {
      if (args.period !== "week" && args.period !== "month") throw Error("请选择周报或月报");
      const cats = permissionContext
        ? allowedReviewCategories(permissionContext.permissions, permissionContext.local, permissionContext.target)
        : undefined;
      result = reviewSummary(state, args.period, todayStr(), cats);
      break;
    }
    case "query_todo": {
      const titleCounts = new Map<string, number>();
      for (const item of state.todo) titleCounts.set(item.标题, (titleCounts.get(item.标题) ?? 0) + 1);
      const terms = typeof args.keyword === "string" ? args.keyword.normalize("NFKC").toLowerCase().trim().split(/\s+/u) : [];
      result =
        state.todo
          .filter(item => terms.every(term => [item.标题, item.备注, todoLocation(item)].some(value => value?.normalize("NFKC").toLowerCase().includes(term))))
          .filter(
            (item) =>
              !args.status ||
              args.status === "全部" ||
              (args.status === "未完成" && ["待办", "进行中"].includes(item.状态)) ||
              item.状态 === args.status,
          )
          .map(
            (item) => {
              const loc = todoLocation(item);
              return (english ? `- ${item.标题} (${item.优先级}/${englishStatus[item.状态] ?? item.状态}${item.截止日期 ? ", due " + item.截止日期 : ""}${loc ? ", at " + loc : ""})`
                : `- ${item.标题}（${item.优先级}/${item.状态}${item.截止日期 ? "，截止" + item.截止日期 : ""}${loc ? "，地点 " + loc : ""}）`) + (titleCounts.get(item.标题)! > 1 ? " · ID " + item.id : "");
            },
          )
          .join("\n") || (english ? "No tasks" : "无待办");
      break;
    }
    case "query_schedule": {
      const date = typeof args.date === "string" && args.date.trim() ? normalizeDate(args.date.trim()) : undefined;
      const keyword = typeof args.keyword === "string" ? args.keyword.normalize("NFKC").trim().toLowerCase() : "";
      const words = keyword.replace(/(?<=\p{Script=Han})(考试|测验)$/u, " $1").split(/\s+/).filter(Boolean);
      const today = todayStr();
      const clock = new Date().toTimeString().slice(0, 5);
      const past = args.scope === "past";
      const limit = typeof args.limit === "number" && Number.isInteger(args.limit) && args.limit >= 1 ? Math.min(args.limit, 20) : 20;
      const events = state.schedule.filter(item => {
        const fields = [item.标题, item.地点, item.备注].map(value => (value ?? "").normalize("NFKC").toLowerCase());
        if (!words.every(word => fields.some(field => field.includes(word)))) return false;
        if (date) return item.日期 === date;
        if (past) return item.日期 < today || item.日期 === today && (item.全天 || !!item.开始时间 && item.开始时间 <= clock);
        return args.scope === "all" || item.日期 >= today;
      }).sort((a, b) => (past ? -1 : 1) * (a.日期.localeCompare(b.日期) || a.开始时间.localeCompare(b.开始时间)));
      result = events.slice(0, limit).map(item => {
        const time = item.全天 ? (english ? "All day" : "全天") : item.开始时间 + (item.开始时间 && item.结束时间 ? `–${item.结束时间}` : "");
        return `- ${[item.日期, time, item.标题, item.地点].filter(Boolean).join(" · ")}`;
      }).join("\n") || (english ? "No matching events in your workbench." : "工作台日历里没有找到符合条件的日程。");
      break;
    }
    case "query_transactions": {
      const start = args.start === undefined ? undefined : normalizeDate(String(args.start));
      const end = args.end === undefined ? undefined : normalizeDate(String(args.end));
      if (start && end && end < start) throw Error("截止日期早于起始日期");
      if (args.kind !== undefined && args.kind !== "收入" && args.kind !== "支出") throw Error("收支类型无效");
      const keyword = String(args.keyword ?? "").normalize("NFKC").toLowerCase().trim();
      const rows = state.txn.filter(row => (!start || row.日期 >= start) && (!end || row.日期 <= end)
        && (!args.kind || row.类型 === args.kind)
        && [row.账户, row.分类, row.备注].some(value => (value ?? "").normalize("NFKC").toLowerCase().includes(keyword)))
        .sort((a, b) => b.日期.localeCompare(a.日期));
      if (!rows.length) { result = english ? "No matching transactions." : "账本中没有符合条件的流水。"; break; }
      const sum = (kind: string) => money(rows.reduce((total, row) => total + (row.类型 === kind ? row.金额 : 0), 0));
      const header = english ? `${rows.length} transactions · Income ${sum("收入")} · Expenses ${sum("支出")}`
        : `共 ${rows.length} 笔 · 收入 ${sum("收入")} · 支出 ${sum("支出")}`;
      const detail = rows.slice(0, 20).map(row => [row.日期, (row.类型 === "收入" ? "+" : "−") + money(row.金额), row.分类, row.账户, row.备注].filter(Boolean).join(" · "));
      result = [header, ...detail, rows.length > 20 ? (english ? "Showing the latest 20." : "已显示最近 20 笔。") : ""].filter(Boolean).join("\n");
      break;
    }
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
      const used = budget ? Math.round((expense / budget) * 100) : 0;
      result = english ? `This month: income ${money(sum("收入"))}, expenses ${money(expense)}, budget ${money(budget)} (${used}% used, ${money(budget - expense)} remaining).`
        : `本月收入 ${money(sum("收入"))}，支出 ${money(expense)}，预算 ${money(budget)}（已用 ${used}%，剩余 ${money(budget - expense)}）`;
      break;
    }
    case "find_free_slot": {
      const day = String(args.日期 || todayStr());
      const slots = freeSlots(state, day, Number(args.时长分钟 ?? 60));
      result = english ? `${day}: ${slots.join(", ") || "No slots of the requested duration"}`
        : `${day} 可用的候选时段：${slots.join("、") || "无满足时长的空闲时段"}`;
      break;
    }
    case "search_memory": {
      const normalize = (value: string) => value.normalize("NFKC").toLowerCase();
      const words = normalize(String(args.关键词 ?? "")).trim().split(/\s+/u).filter(Boolean);
      const allRows = await listSessionMemory(mode, sessionId, true);
      const rows = permissionContext && !permissionContext.local
        ? allRows.filter((row) => isMemoryShareValid(row, permissionContext.permissions, permissionContext.target))
        : allRows;
      const matches = rows.filter(item => words.every(word => normalize(item.content).includes(word)));
      const limit = words.length ? 20 : 5;
      result = matches.slice(0, limit).map(item => "- " + item.content).join("\n") || (permissionContext && !permissionContext.local ? "无已授权共享的相关记忆" : "无相关记忆");
      if (matches.length > limit) result += `\n共匹配 ${matches.length} 条，已显示前 ${limit} 条。`;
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

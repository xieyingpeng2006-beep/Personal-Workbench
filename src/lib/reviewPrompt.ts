import { addDays, money, todayStr, type AppState } from "./types";

export interface ReviewCategories {
  schedule?: boolean;
  todo?: boolean;
  finance?: boolean;
}

export function reviewSummary(
  state: AppState,
  type: "week" | "month",
  today = todayStr(),
  categories?: ReviewCategories,
) {
  const allowSchedule = categories ? categories.schedule === true : true;
  const allowTodo = categories ? categories.todo === true : true;
  const allowFinance = categories ? categories.finance === true : true;
  const start = type === "week" ? addDays(today, -6) : today.slice(0, 8) + "01";
  const inPeriod = (date: string) => date >= start && date <= today;
  const label = type === "week" ? "最近七天周报" : "本月月报";
  const lines: string[] = [`${label}（${start} 至 ${today}）`];
  if (allowSchedule) {
    const events = state.schedule.filter(event => inPeriod(event.日期));
    lines.push(`日程：共 ${events.length} 条${events.length ? "：" + events.map(event => event.标题).join("、") : ""}。`);
  }
  if (allowTodo) {
    const done = state.todo.filter(todo => todo.状态 === "已完成").length;
    lines.push(`待办快照：当前共有 ${done} 条标记为已完成，未记录完成时间，不能计为本期完成数。`);
  }
  if (allowFinance) {
    let income = 0, expense = 0;
    for (const txn of state.txn) {
      if (!inPeriod(txn.日期)) continue;
      if (txn.类型 === "收入") income += Number(txn.金额) || 0;
      else if (txn.类型 === "支出") expense += Number(txn.金额) || 0;
    }
    lines.push(`收支：收入 ${money(income)}，支出 ${money(expense)}，月预算 ${money(state.settings.budget)}。`);
  }
  if (lines.length === 1) {
    lines.push("当前未授权包含日程、待办或财务数据。");
  }
  return lines.join("\n");
}

export function buildReviewPrompt(
  state: AppState,
  type: "week" | "month",
  categories?: ReviewCategories,
  today = todayStr(),
) {
  return `根据以下工作台数据生成复盘报告，并给出下一步建议。用简洁中文分点输出。\n${reviewSummary(state, type, today, categories)}`;
}

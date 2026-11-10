import { addDays, todayStr } from "./types";
import { emptyUsage, type UsageTotal, type UsageDay } from "./agentUsage";

export const usageProviders = { deepseek: "DeepSeek", kimi: "Kimi", glm: "GLM", qwen: "千问", codex: "Codex", grok: "Grok" };
export const USAGE_PAGE_SIZE = 25;
export interface UsageFilter { from: string; to: string; provider: string; model: string }
export interface UsageModel extends UsageTotal { model: string; provider: string }
export interface UsageEntry {
  id: string; model: string; profile: string; token_in: number; token_out: number; latency_ms: number; created_at: number;
}

export const totalTokens = (row: UsageTotal) => row.token_in + row.token_out;
export const usageNumber = (value: number | null | undefined) => value == null ? "—" : value.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
export const usageDateTime = (value: string | number | null | undefined) => value == null ? "—" :
  new Date(value).toLocaleString("zh-CN", { hour12: false });
export function quotaError(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error && "message" in error) return String(error.message);
  return typeof error === "string" ? error : "操作失败，请重试";
}

export function usageRange(days: number) {
  const to = todayStr();
  return { from: addDays(to, 1 - days), to };
}

export function usageBounds({ from, to }: UsageFilter) {
  const valid = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
  if (!valid(from) || !valid(to) || from < "1900-01-01" || to > "9998-12-31" || to < from || to > addDays(from, 365)) throw new Error("请选择有效日期，最多 366 天");
  return [new Date(from + "T00:00:00").getTime(), new Date(addDays(to, 1) + "T00:00:00").getTime()];
}

export function usageIdentity(model: string) {
  const prefix = model.split("/", 1)[0];
  if (model.includes("/") && ["deepseek", "kimi", "glm", "qwen"].includes(prefix)) {
    return { provider: prefix, name: model.slice(prefix.length + 1) };
  }
  return { provider: "deepseek", name: model };
}

export function fillCenterDays(rows: UsageDay[], from: string, to: string) {
  const byDay = new Map(rows.map(row => [row.day, row]));
  const days: UsageDay[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(byDay.get(day) ?? { ...emptyUsage(), day });
  return days;
}

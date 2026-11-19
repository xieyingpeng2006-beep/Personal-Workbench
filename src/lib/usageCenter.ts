import type { ProviderId, ProviderSnapshot, QuotaWindow } from "./quotaTypes";
import { AGENT_PROVIDERS, isAgentProvider, providerAccountNames } from "./agentProviders";
import { loadAgentCatalog, loadCustomModels, providerModels } from "./agentModels";
import { addDays, todayStr } from "./types";
import { emptyUsage, type UsageTotal, type UsageDay } from "./agentUsage";

export const usageProviders = providerAccountNames;
export const USAGE_PREVIEW_SIZE = 6;
export const USAGE_PAGE_SIZE = 25;
export const ledgerApiProviders = ["gemini", "custom"] as const;
export type LedgerApiProvider = (typeof ledgerApiProviders)[number];
export const API_CARD_DAYS = 30;

const paidTiers: Partial<Record<ProviderId, Record<string, string>>> = {
  codex: {
    go: "Go", plus: "Plus", pro: "Pro", prolight: "Pro Lite", ultra: "Ultra", team: "Team",
    business: "Business", enterprise: "Enterprise", edu: "Edu",
  },
  grok: {
    supergrok: "SuperGrok", supergroklite: "SuperGrok Lite", supergrokheavy: "SuperGrok Heavy", heavy: "SuperGrok Heavy",
    premium: "Premium", premiumplus: "Premium+", xpremium: "Premium", xpremiumplus: "Premium+", ultra: "Ultra",
  },
  glm: { lite: "Coding Plan Lite", pro: "Coding Plan Pro", max: "Coding Plan Max", ultra: "Coding Plan Ultra" },
};

export function quotaMembership(provider: ProviderId, { plan, status }: Pick<ProviderSnapshot, "plan" | "status">) {
  if (!plan || status === "unauthorized" || status === "not_configured") return undefined;
  const tiers = paidTiers[provider];
  for (const value of [plan.tier, plan.name]) {
    const key = value?.trim().toLowerCase().replace(/\+/g, "plus").replace(/[\s_-]+/g, "")
      .replace(/^(?:chatgpt|grok|glmcodingplan|codingplan)/, "");
    if (key && tiers && Object.prototype.hasOwnProperty.call(tiers, key)) return tiers[key];
  }
  return undefined;
}

export function quotaUsedPercent(quota: Pick<QuotaWindow, "usedPercent" | "remainingPercent" | "used" | "limit">): number | undefined {
  const reported = quota.usedPercent ?? (quota.remainingPercent == null ? undefined : 100 - quota.remainingPercent);
  const used = reported ?? (quota.used != null && quota.limit != null && quota.limit > 0 ? quota.used / quota.limit * 100 : undefined);
  return used != null && Number.isFinite(used) ? Math.min(100, Math.max(0, used)) : undefined;
}

export function quotaPeriod(quota: Pick<QuotaWindow, "windowMinutes" | "label" | "id">): string | undefined {
  if (quota.id.startsWith("pkg-")) return undefined;
  const minutes = quota.windowMinutes;
  if (minutes === 300) return "5 小时";
  if (minutes === 10080 || /每周|^weekly$/i.test(quota.label) || quota.id === "weekly") return "每周";
  if (/每月|月度|^monthly$/i.test(quota.label) || quota.id === "monthly") return "每月";
  if (minutes != null && Number.isFinite(minutes) && minutes > 0) {
    if (minutes % 1440 === 0) return `${minutes / 1440} 天`;
    if (minutes % 60 === 0) return `${minutes / 60} 小时`;
    return `${minutes} 分钟`;
  }
  return undefined;
}
export interface UsageFilter { from: string; to: string; provider: string; model: string }
export interface UsageModel extends UsageTotal { model: string; provider: string }
export interface UsageEntry {
  id: string; model: string; profile: string; token_in: number; token_out: number; latency_ms: number; created_at: number;
}

export const usageProviderLabel = (id: string) => usageProviders[id as keyof typeof usageProviders] ?? id;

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
  if (model.startsWith("grok-cursor/")) return { provider: "grok", name: model.slice(prefix.length + 1) };
  if (model.includes("/") && isAgentProvider(prefix)) {
    return { provider: prefix, name: model.slice(prefix.length + 1) };
  }
  return { provider: "deepseek", name: model };
}

export function loadUsageModelLabels() {
  const names = new Map<string, string>();
  for (const { id } of AGENT_PROVIDERS) {
    const saved = loadCustomModels(id);
    const catalog = [...providerModels(id), ...loadAgentCatalog(id)];
    const models = id === "custom" ? [...catalog, ...saved] : [...saved, ...catalog];
    for (const model of models) names.set(`${id}/${model.id}`, model.name);
  }
  return (model: string) => {
    const { provider, name } = usageIdentity(model);
    return names.get(`${provider}/${name}`) ?? name;
  };
}

export function fillCenterDays(rows: UsageDay[], from: string, to: string) {
  const byDay = new Map(rows.map(row => [row.day, row]));
  const days: UsageDay[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(byDay.get(day) ?? { ...emptyUsage(), day });
  return days;
}

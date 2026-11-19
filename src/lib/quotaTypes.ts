export type ProviderId = "deepseek" | "kimi" | "glm" | "qwen" | "codex" | "grok";
export type AlertProviderId = ProviderId | "gemini" | "custom";

export type ProviderKind = "api_key" | "cli";

export type ProviderStatus = "ok" | "warning" | "error" | "unauthorized" | "not_configured";

export type Health = "normal" | "warning" | "critical" | "error" | "offline";

export interface ProviderError {
  code: string;
  message: string;
  retryable: boolean;
}

export interface MonetaryBalance {
  currency: string;
  available?: number;
  cash?: number;
  granted?: number;
  voucher?: number;
  kind?: string;
}

export interface QuotaWindow {
  id: string;
  label: string;
  usedPercent?: number;
  remainingPercent?: number;
  used?: number;
  limit?: number;
  /** 资源包计量单位。百分比窗口与旧快照可能没有此字段。 */
  unit?: string;
  windowMinutes?: number;
  resetAt?: string;
}

export interface ProviderSnapshot {
  provider: ProviderId;
  accountId?: string;
  displayName: string;
  status: ProviderStatus;
  source: "official_api" | "cli" | "cli_auth" | "local_cache";
  plan?: { name?: string; tier?: string };
  monetaryBalances: MonetaryBalance[];
  quotaWindows: QuotaWindow[];
  subscriptionResets?: { availableCount: number; expirations?: string[] };
  lastUpdated?: string;
  error?: ProviderError;
  parserVersion?: string;
  debugNote?: string;
}

export interface ProviderOverview {
  provider: ProviderId;
  displayName: string;
  kind: ProviderKind;
  credentialConfigured: boolean;
  codingConfigured?: boolean;
  codingRegion?: "cn" | "global";
  accountConfigured?: boolean;
  snapshot: ProviderSnapshot;
  health: Health;
}

export interface AlertRule {
  id: string;
  provider: AlertProviderId;
  metric: string;
  operator: "lt" | "lte" | "gt" | "gte";
  threshold: number;
  cooldownMinutes: number;
  enabled: boolean;

}

export interface AlertEvent {
  id: number;
  ruleId?: string | null;
  provider: AlertProviderId;
  metric: string;
  message: string;
  createdAt: string;
}

export interface RangeSummary {
  label: string;
  delta: number | null;
  spend: number | null;
  averageDailySpend: number | null;
  estimatedExhaustion: string | null;
}

export interface HistoryPoint {
  recordedAt: string;
  available: number | null;
  currency: string | null;
}

export interface QuotaSummary {
  windowId: string;
  label: string;
  remainingPercent: number | null;
  burnPercentPerDay: number | null;
  resetAt: string | null;
  estimatedExhaustion: string | null;
}

export interface HistoryReport {
  provider: ProviderId;
  displayName: string;
  currency: string | null;
  day: RangeSummary;
  week: RangeSummary;
  month: RangeSummary;
  series: HistoryPoint[];
  quotas: QuotaSummary[];
}

export interface CenterData {
  providers: ProviderOverview[];
  rules: AlertRule[];
  events: AlertEvent[];
  monitors: Record<string, boolean>;
  nextRefresh: Record<string, string | null>;
  networkBackoff?: ProviderId[];
}

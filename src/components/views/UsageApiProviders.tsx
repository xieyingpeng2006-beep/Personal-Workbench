import { useLocale } from "../../lib/locale";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { emptyUsage, type UsageTotal } from "../../lib/agentUsage";
import { loadCustomModels } from "../../lib/agentModels";
import { customProtocol, customProtocolLabels, type CustomProtocol } from "../../lib/agentProviders";
import { getLedgerApiTotals } from "../../lib/db";
import { API_CARD_DAYS, totalTokens, usageNumber, usageProviders, type LedgerApiProvider } from "../../lib/usageCenter";
import { QuotaLink } from "./QuotaPanels";

type CredentialState = { configured: boolean; host?: string; protocol?: CustomProtocol };
type CardData = {
  credential?: CredentialState;
  credentialError: boolean;
  total?: UsageTotal;
};

async function readGatewayCredential(): Promise<CredentialState> {
  const [hasKey, config] = await Promise.all([
    invoke<boolean>("has_api_key", { provider: "custom" }),
    invoke<{ baseUrl?: string; protocol?: CustomProtocol }>("llm_provider_config", { provider: "custom" }),
  ]);
  const host = config.baseUrl ? new URL(config.baseUrl).host : undefined;
  return { configured: Boolean(hasKey && host), host, protocol: customProtocol(config.protocol) };
}

export function useApiUsageCards(active: boolean) {
  const [data, setData] = useState<Partial<Record<LedgerApiProvider, CardData>>>({});
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(active);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!active) return;
    let current = true;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      const request = ++generation;
      setLoading(true);
      const [totals, gemini, custom] = await Promise.allSettled([
        getLedgerApiTotals(),
        invoke<boolean>("has_api_key", { provider: "gemini" }).then(configured => ({ configured: Boolean(configured) })),
        readGatewayCredential(),
      ]);
      if (!current || generation !== request) return;
      setData(previous => {
        const card = (provider: LedgerApiProvider, credential: PromiseSettledResult<CredentialState>): CardData => ({
          credential: credential.status === "fulfilled" ? credential.value : previous[provider]?.credential,
          credentialError: credential.status === "rejected",
          total: totals.status === "fulfilled" ? totals.value.find(row => row.provider === provider) ?? emptyUsage() : previous[provider]?.total,
        });
        return { gemini: card("gemini", gemini), custom: card("custom", custom) };
      });
      setError(totals.status === "rejected");
      setLoading(false);
    };
    const changed = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 180);
    };
    const subscription = listen("llm-usage-updated", changed);
    void subscription.catch(() => {});
    window.addEventListener("focus", changed);
    window.addEventListener("wb-api-keys-changed", changed);
    window.addEventListener("wb-agent-model-catalog-changed", changed);
    void load();
    return () => {
      current = false;
      clearTimeout(timer);
      window.removeEventListener("focus", changed);
      window.removeEventListener("wb-api-keys-changed", changed);
      window.removeEventListener("wb-agent-model-catalog-changed", changed);
      void subscription.then(unlisten => unlisten()).catch(() => {});
    };
  }, [active, revision]);
  return { data, error, loading, refresh: () => setRevision(value => value + 1) };
}

function CredentialBadge({ data }: { data?: CardData }) {
  const { t: ui } = useLocale();
  const configured = data?.credential?.configured;
  return <span className={`uc-badge${data?.credentialError ? " uc-error" : configured ? " uc-normal" : ""}`}>
    {data?.credentialError ? ui("配置读取失败", "Could not read configuration") : configured == null ? ui("读取配置中", "Loading configuration") : configured ? ui("已配置", "Configured") : ui("待配置", "Setup required")}
  </span>;
}

export function UsageApiCard({ provider, selected, data, onSelect }: {
  provider: LedgerApiProvider; selected: boolean; data?: CardData; onSelect: () => void;
}) {
  const { t: ui } = useLocale();
  return <button className="uc-panel uc-provider-card" aria-pressed={selected} onClick={onSelect}>
    <span className="uc-row"><strong>{usageProviders[provider]}</strong><CredentialBadge data={data} /></span>
    <span className="uc-provider-value">{usageNumber(data?.total && totalTokens(data.total))} Token</span>
    <span className="uc-muted">{ui("近", "Last")} {API_CARD_DAYS} {ui("天 · 本机账本", " days · local ledger")}</span>
    <span className="uc-muted">{provider === "gemini" ? ui("Google AI Studio · 仅 API Key", "Google AI Studio · API key only") : customProtocolLabels[data?.credential?.protocol ?? "chat_completions"]}</span>
  </button>;
}

export function UsageApiDetail({ provider, data, error, loading, onRefresh, onLedger, onManage }: {
  provider: LedgerApiProvider; data?: CardData; error: boolean; loading: boolean;
  onRefresh: () => void; onLedger: () => void; onManage: () => void;
}) {
  const { t: ui } = useLocale();
  const gemini = provider === "gemini";
  const metrics = [
    ["已记账调用", data?.total?.calls],
    ["输入 Token", data?.total?.token_in],
    ["输出 Token", data?.total?.token_out],
  ] as const;
  const title = gemini ? "Gemini API 用量" : "第三方 API 用量";
  return <section className="uc-panel uc-provider-detail" aria-label={title}>
    <div className="uc-row uc-provider-heading">
      <div><h2>{title}</h2><div className="uc-muted">{ui("近", "Last")} {API_CARD_DAYS} {ui("天 · 本机账本", " days · local ledger")}</div></div>
      <div className="uc-actions">
        <button className="btn btn-soft btn-sm" disabled={loading} onClick={onRefresh}>{ui("刷新本地数据", "Refresh local data")}</button>
        <button className="btn btn-soft btn-sm" onClick={onManage}>{gemini ? ui("管理 Gemini API Key", "Manage Gemini API key") : ui("管理第三方凭据与模型", "Manage third-party credentials and models")}</button>
        <button className="btn btn-primary btn-sm" onClick={onLedger}>{ui("查看本地用量", "View local usage")}</button>
      </div>
    </div>
    {error && <p className="uc-message" role="status">{ui("本地账本读取失败。", "Could not read the local ledger.")}{data?.total ? ui("当前显示上次读取的数据。", "Showing the last result.") : ui("可刷新重试。", "Refresh to retry.")}</p>}
    <div className="uc-balances" aria-busy={loading}>
      {metrics.map(([label, value]) => <div className="uc-inset" key={label}><span className="uc-muted">{label}</span><strong>{usageNumber(value)}</strong></div>)}
    </div>
    <p className="uc-muted uc-api-ledger-note">{ui("统计工作台内返回 Token 并已记账的调用。", "Counts Workspace calls with recorded token usage.")}{data?.total?.calls === 0 && `近 ${API_CARD_DAYS} 天暂无记录。`}</p>
    <section className="uc-quota-group" aria-label={gemini ? "Google AI Studio" : ui("第三方接入", "Third-party API")}>
      <div className="uc-row"><h3>{gemini ? "Google AI Studio" : customProtocolLabels[data?.credential?.protocol ?? "chat_completions"]}</h3><CredentialBadge data={data} /></div>
      {gemini ? <>
        <p className="uc-muted">Gemini 使用 AI Studio 签发的 API Key 调用 Google 官方 API。项目配额、用量与账单可在 AI Studio 查看。</p>
        <div className="uc-actions"><QuotaLink url="https://aistudio.google.com/usage">{ui("AI Studio 用量", "AI Studio usage")}</QuotaLink>
          <QuotaLink url="https://aistudio.google.com/billing">{ui("AI Studio 账单", "AI Studio billing")}</QuotaLink></div>
      </> : <>
        <p className="uc-muted uc-api-endpoint">{ui("网关 ·", "Gateway ·")} {data?.credential?.host ?? "待配置"}　{ui("已保存模型 ·", "Saved models ·")} {usageNumber(loadCustomModels("custom").length)}</p>
        <p className="uc-muted">{ui("余额、账单和限额在该网关的管理控制台查看。", "View balances, billing, and limits in the gateway console.")}</p>
      </>}
    </section>
  </section>;
}

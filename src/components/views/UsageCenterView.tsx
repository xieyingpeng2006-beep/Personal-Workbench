import { useLocale } from "../../lib/locale";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Icon } from "../../lib/icons";
import { FEATURE_ICONS } from "../../lib/constants";
import { ledgerApiProviders, quotaError, quotaMembership, quotaPeriod, quotaUsedPercent, usageDateTime, usageNumber, usageProviders, type LedgerApiProvider } from "../../lib/usageCenter";
import type { CenterData, HistoryReport, ProviderId } from "../../lib/quotaTypes";
import { isAgentProvider, isCliAgentProvider, saveAgentAccess, useAgentAccess } from "../../lib/agentProviders";
import { AgentProviderSettings } from "../AgentProviderSettings";
import { AgentMediaSettings } from "../AgentMediaSettings";
import { ConfirmAction } from "../ConfirmAction";
import { ExtraCredential, ProviderDetail, ProviderRuleCard, QuotaHistory, type QuotaAction } from "./QuotaPanels";
import { UsageCliAccess } from "./UsageCliAccess";
import { UsageLedger } from "./UsageLedger";
import { UsageApiCard, UsageApiDetail, useApiUsageCards } from "./UsageApiProviders";

const pages = [
  ["local", "本地用量", "Local usage"], ["providers", "服务商额度", "Provider quotas"],
  ["history", "额度历史", "Quota history"], ["alerts", "提醒规则", "Alert rules"], ["settings", "凭据管理", "Credentials"],
] as const;
type UsagePage = (typeof pages)[number][0];
const descriptions: Record<UsagePage, [string, string]> = {
  local: ["查看 Chat / Work 的 API 和 CLI 返回的 Token 用量。", "View tokens reported by Chat and Work API or CLI calls."],
  providers: ["查看服务商余额、套餐窗口和本机 API 用量。", "View provider balances, subscription quotas, and local API usage."],
  history: ["比较本机采集的余额变化和额度趋势。", "Compare locally recorded balances and quota trends."],
  alerts: ["设置 API 可用余额与订阅可用额度提醒。", "Set alerts for API balances and remaining subscription quotas."],
  settings: ["管理 Chat / Work 共用密钥、音频服务和本机 CLI 登录。", "Manage shared API keys, audio services, and local CLI sign-ins."],
};
const statusNames = { ok: "已更新", warning: "部分可用", error: "刷新失败", unauthorized: "授权失效", not_configured: "待配置" };
const accessProviders = ["codex", "grok"] as const;
const accessLabels = { subscription: "订阅登录", api: "API Key" };

export function UsageCenterView({ showToast }: { showToast: (message: string) => void }) {
  const { t: ui } = useLocale();
  const [requestedPage, setPage] = useState<UsagePage>("local");
  const [page, pageLabel, pageLabelEn] = pages.find(([id]) => id === requestedPage) ?? pages[0];
  useLayoutEffect(() => { window.scrollTo(0, 0); }, [page]);
  const agentAccess = useAgentAccess();
  const [draftAccess, setDraftAccess] = useState<Partial<typeof agentAccess>>({});
  const selectedAccess = { ...agentAccess, ...draftAccess };
  const changedProviders = accessProviders.filter(provider => selectedAccess[provider] !== agentAccess[provider]);
  const [selected, setSelected] = useState<ProviderId>("deepseek");
  const [selectedApi, setSelectedApi] = useState<LedgerApiProvider>();
  const [ledgerShortcut, setLedgerShortcut] = useState<{ provider?: LedgerApiProvider; revision: number }>({ revision: 0 });
  const [credentialTarget, setCredentialTarget] = useState<ProviderId | LedgerApiProvider>();
  const apiCards = useApiUsageCards(page === "providers");
  const [data, setData] = useState<CenterData>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const action = useRef(false);
  const reload = useCallback(async () => {
    const generation = ++request.current;
    try {
      const result = await invoke<CenterData>("quota_overview");
      if (request.current === generation) { setData(result); setError(""); }
      return true;
    } catch (e) {
      if (request.current === generation) setError(quotaError(e));
      return false;
    }
  }, []);
  const remote = page !== "local";
  useEffect(() => {
    if (!remote) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const changed = () => {
      if (!active) return;
      clearTimeout(timer);
      timer = setTimeout(() => void reload(), 180);
    };
    const subscription = listen("quota-updated", changed);
    void subscription.catch(() => {});
    void reload();
    window.addEventListener("wb-api-keys-changed", changed);
    window.addEventListener("focus", changed);
    return () => {
      active = false;
      request.current++;
      clearTimeout(timer);
      window.removeEventListener("wb-api-keys-changed", changed);
      window.removeEventListener("focus", changed);
      void subscription.then(unlisten => unlisten()).catch(() => {});
    };
  }, [remote, reload]);

  const run: QuotaAction = async (command, args) => {
    if (action.current) throw new Error("请等待当前操作完成");
    action.current = true;
    setBusy(true);
    try {
      await invoke(command, args);
      const { provider, enabled } = args;
      if (command === "quota_monitor" && typeof provider === "string" && typeof enabled === "boolean") {
        setData(current => current && { ...current, monitors: { ...current.monitors, [provider]: enabled } });
      }
      const loaded = await reload();
      showToast(!loaded ? "操作已完成，页面读取失败，请重试读取。"
        : command === "quota_refresh" ? "查询完成，请查看服务商状态。" : "已保存。");
    } catch (e) {
      showToast(quotaError(e));
      throw e;
    } finally { action.current = false; setBusy(false); }
  };
  const provider = data?.providers.find(item => item.provider === selected);
  const liveSubscription = page === "providers" && !selectedApi && data?.monitors[selected] === true &&
    (selected === "codex" || selected === "grok" || (selected === "glm" && provider?.codingConfigured));
  useEffect(() => {
    if (!liveSubscription) return;
    let active = true;
    let pending = false;
    const update = () => {
      if (!active || pending || action.current || document.visibilityState !== "visible") return;
      pending = true;
      void invoke("quota_refresh_visible_subscription", { provider: selected }).catch(() => {}).finally(() => {
        pending = false;
        if (active) void reload();
      });
    };
    update();
    const timer = window.setInterval(update, 30_000);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [liveSubscription, selected, reload]);
  const [histories, setHistories] = useState<Partial<Record<ProviderId, HistoryReport>>>();
  const history = histories?.[selected];
  const [historyError, setHistoryError] = useState("");
  const [historyRetry, setHistoryRetry] = useState(0);
  const sampledAt = provider?.snapshot.lastUpdated;
  useEffect(() => {
    if (page !== "history") return;
    let active = true;
    setHistoryError("");
    void invoke<HistoryReport>("quota_history", { provider: selected }).then(report => {
      if (active) setHistories(old => ({ ...old, [selected]: report }));
    }).catch(e => { if (active) setHistoryError(quotaError(e)); });
    return () => { active = false; };
  }, [page, selected, sampledAt, historyRetry]);

  return <section className="usage-center" aria-label={ui("用量中心", "Usage Center")}>
    <header className="uc-heading">
      <span className="uc-heading-icon"><Icon name={FEATURE_ICONS.usage} size={24} /></span>
      <div><h1>{ui("用量中心", "Usage Center")}</h1><p>{ui("工作台 Token 账本与服务商额度管理", "Workspace token ledger and provider quotas")}</p></div>
    </header>
    <nav className="uc-tabs" aria-label={ui("用量中心页面", "Usage Center pages")}>
      {pages.map(([id, label, labelEn]) => <button key={id} aria-current={page === id ? "page" : undefined}
        onClick={() => { if (id === "settings" && page !== id) setCredentialTarget(undefined); setPage(id); }}>{ui(label, labelEn)}</button>)}
    </nav>
    <div className="uc-content">
    <div className="uc-page-head"><h2>{ui(pageLabel, pageLabelEn)}</h2><p>{ui(...descriptions[page])}</p></div>
    <div hidden={remote} className="uc-body">
      <UsageLedger key={ledgerShortcut.revision} active={!remote} initialProvider={ledgerShortcut.provider} />
    </div>
    {remote && <div className="uc-body">
      {error && <div className="uc-message" role="alert">{error}<button className="btn btn-soft btn-sm" onClick={() => void reload()}>{ui("重试读取", "Retry loading")}</button></div>}
      {!data && !error && page !== "settings" && <div className="uc-panel uc-loading" role="status">{ui("正在读取服务商额度…", "Loading provider quotas…")}</div>}
      {page === "providers" && <>
        <div className="uc-provider-grid" role="group" aria-label={ui("选择服务商", "Choose provider")}>
          {data?.providers.map(item => {
            const snapshot = item.snapshot;
            const balances = snapshot.monetaryBalances.filter(balance => balance.kind !== "credits");
            const credits = snapshot.monetaryBalances.filter(balance => balance.kind === "credits");
            const quota = snapshot.quotaWindows
              .filter(q => q.id !== "credits" && quotaUsedPercent(q) != null)
              .sort((a, b) => quotaUsedPercent(b)! - quotaUsedPercent(a)!)[0];
            const used = quota ? quotaUsedPercent(quota) : undefined;
            const period = quota ? quotaPeriod(quota) : undefined;
            const isCli = item.kind === "cli";
            const membership = quotaMembership(item.provider, snapshot);
            const summary = isCli ? (used != null ? `${period ?? "订阅"}已用 ${usageNumber(used)}%` : "订阅待查询") :
              balances.length === 1 ? `${usageNumber(balances[0].available)} ${balances[0].currency}` :
                balances.length > 1 ? `${balances.length} 项余额` : used != null ? `${period ? period + " · " : ""}已用 ${usageNumber(used)}%` : "—";
            return <button key={item.provider} className="uc-panel uc-provider-card" aria-pressed={!selectedApi && selected === item.provider} onClick={() => {
              setSelectedApi(undefined);
              setSelected(item.provider);
            }}>
              <span className="uc-row"><span className="uc-provider-title"><strong>{usageProviders[item.provider]}</strong>
                {membership && <span className="uc-member-badge">{membership}</span>}</span>
                <span className={`uc-badge uc-${item.health}`}>{statusNames[snapshot.status]}</span></span>
              <span className="uc-provider-value">{summary}</span>
              {isCli && <span className="uc-muted">{ui("额外 Credits ·", "Additional credits ·")} {credits.length === 1 ? usageNumber(credits[0].available) : credits.length > 1 ? `${credits.length} 项余额` : "—"}</span>}
              <span className="uc-muted">{snapshot.source === "local_cache" && snapshot.lastUpdated ? ui("上次缓存", "Cached") : item.kind === "cli" ? ui("本机 CLI", "Local CLI") : ui("服务商接口", "Provider API")}
                {data.monitors[item.provider] ? " · 自动监测" : ""}</span>
            </button>;
          })}
          {ledgerApiProviders.map(id => <UsageApiCard key={id} provider={id} data={apiCards.data[id]}
            selected={selectedApi === id} onSelect={() => setSelectedApi(id)} />)}
        </div>
        {selectedApi ? <UsageApiDetail key={selectedApi} provider={selectedApi} data={apiCards.data[selectedApi]}
          error={apiCards.error} loading={apiCards.loading} onRefresh={apiCards.refresh}
          onManage={() => { setCredentialTarget(selectedApi); setPage("settings"); }}
          onLedger={() => { setLedgerShortcut(previous => ({ provider: selectedApi, revision: previous.revision + 1 })); setPage("local"); }} /> :
        provider && data && <ProviderDetail item={provider} data={data} busy={busy} run={run} onManage={() => {
          setCredentialTarget(provider.provider);
          setPage("settings");
        }} />}
      </>}
      {page === "history" && data && <>
        <div className="uc-fields uc-panel uc-history-tools"><label><span>{ui("历史服务商", "Provider history")}</span><select aria-label={ui("历史服务商", "Provider history")} value={selected} onChange={e => setSelected(e.target.value as ProviderId)}>
          {data.providers.map(item => <option value={item.provider} key={item.provider}>{usageProviders[item.provider]}</option>)}
        </select></label><span className="uc-muted">{ui("最近 31 天 · 本机采样", "Last 31 days · Local samples")}</span></div>
        {historyError && <div className="uc-message" role="alert">{historyError}
        <button className="btn btn-soft btn-sm" onClick={() => setHistoryRetry(v => v + 1)}>{ui("重试历史", "Retry history")}</button>
      </div>}
      {history?.provider === selected ? <QuotaHistory report={history} /> :
        !historyError && <div className="uc-panel uc-loading" role="status">{ui("正在读取额度历史…", "Loading quota history…")}</div>}
      </>}
      {page === "alerts" && data && <>
        <section className="uc-rule-settings" aria-label={ui("阈值设置", "Alert thresholds")}>
          <div className="uc-section-head"><h2>{ui("阈值设置", "Alert thresholds")}</h2>
            <p>{ui("刷新取得有效数据后检查规则。中国区余额用 CNY，国际区用 USD，订阅额度用百分比。", "Refresh provider data to evaluate rules. China balances use CNY, international balances use USD, and subscription quotas use percentages.")}</p></div>
          {[...data.providers.map(item => item.provider), ...ledgerApiProviders].map(provider => <ProviderRuleCard key={provider} provider={provider}
            rules={data.rules.filter(rule => rule.provider === provider)} busy={busy} run={run} />)}
        </section>
        <section className="uc-panel"><h2>{ui("最近提醒", "Recent alerts")}</h2>{data.events.length ? <ul className="uc-events">
          {data.events.map(event => <li key={event.id}><span>{event.provider === "codex" ? event.message.replace(/^Codex\b/, usageProviders.codex) : event.message}</span><time dateTime={event.createdAt}>{usageDateTime(event.createdAt)}</time></li>)}
        </ul> : <p className="uc-empty">{ui("暂无提醒。", "No alerts yet.")}</p>}</section>
      </>}
      {page === "settings" && <>
        <section className="uc-panel">
          <div className="uc-section-head"><h2>{ui("Chat / Work 调用方式", "Chat / Work connection")}</h2><p>{ui("ChatGPT 和 Grok 可切换订阅登录与 API Key。Gemini 固定使用 Google 官方 API Key。", "ChatGPT and Grok support subscription sign-in or API keys. Gemini uses a Google API key.")}</p></div>
          <div className="uc-fields uc-access-fields">
            {accessProviders.map(provider => <label key={provider}>
              {usageProviders[provider]}
              <select value={selectedAccess[provider]} onChange={e => {
                const value = e.target.value === "api" ? "api" : "subscription";
                setDraftAccess(previous => ({ ...previous, [provider]: value }));
              }}>
                <option value="subscription">{accessLabels.subscription}</option>
                <option value="api">{accessLabels.api}</option>
              </select>
            </label>)}
            <ConfirmAction className="btn btn-primary btn-sm" disabled={!changedProviders.length}
              title={ui("确认切换 Chat / Work 调用方式？", "Switch the Chat / Work connection method?")} confirmLabel={ui("确认应用", "Apply")}
              description={<ul>{changedProviders.map(provider =>
                <li key={provider}>{usageProviders[provider]}{ui("切换为", "Switch to")} {accessLabels[selectedAccess[provider]]}</li>
              )}</ul>} onConfirm={() => {
              try {
                saveAgentAccess(selectedAccess);
                setDraftAccess({});
                showToast("调用方式已应用。");
              } catch { showToast("调用方式保存失败，请重试。"); }
            }}>{ui("应用", "Apply")}</ConfirmAction>
          </div>
        </section>
        <UsageCliAccess onRefresh={provider => {
          setSelectedApi(undefined);
          setSelected(provider);
          setPage("providers");
          void run("quota_refresh", { provider }).catch(() => {});
        }} />
        <div className="uc-credential-grid">
        <section className="uc-panel"><div className="uc-section-head"><h2>{ui("共用 API Key", "Shared API keys")}</h2><p>{ui("与 Chat / Work 共用本机加密凭据，修改后同步生效。", "Encrypted credentials are shared by Chat and Work. Changes take effect in both.")}</p></div>
          <AgentProviderSettings initialProvider={isAgentProvider(credentialTarget) && !isCliAgentProvider(credentialTarget) ? credentialTarget : undefined} />
        </section>
        <div className="uc-extra-credentials">{(["glm", "qwen"] as const).map(id => {
          const entry = data?.providers.find(item => item.provider === id);
          return <ExtraCredential provider={id} key={id} busy={busy || !data} codingRegion={entry?.codingRegion}
            configured={!!entry?.[id === "glm" ? "codingConfigured" : "accountConfigured"]} run={run} />;
        })}</div>
        </div>
        <AgentMediaSettings />
      </>}
    </div>}
    </div>
  </section>;
}

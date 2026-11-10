import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Icon } from "../../lib/icons";
import { quotaError, usageDateTime, usageNumber, usageProviders } from "../../lib/usageCenter";
import type { CenterData, HistoryReport, ProviderId } from "../../lib/quotaTypes";
import { AgentProviderSettings } from "../AgentProviderSettings";
import { ExtraCredential, ProviderDetail, QuotaHistory, RuleEditor, type QuotaAction } from "./QuotaPanels";
import { UsageLedger } from "./UsageLedger";

const pages = [
  ["local", "本地用量"], ["providers", "服务商额度"], ["history", "额度历史"], ["alerts", "提醒规则"], ["settings", "凭据管理"],
] as const;
const statusNames = { ok: "已更新", warning: "部分可用", error: "刷新失败", unauthorized: "授权失效", not_configured: "待配置" };

export function UsageCenterView({ initializing, showToast }: { initializing: boolean; showToast: (message: string) => void }) {
  const [page, setPage] = useState<(typeof pages)[number][0]>("local");
  const [selected, setSelected] = useState<ProviderId>("deepseek");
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
    } catch (e) {
      if (request.current === generation) setError(quotaError(e));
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
    window.addEventListener("wb-api-keys-changed", changed);
    void reload();
    return () => {
      active = false;
      request.current++;
      clearTimeout(timer);
      window.removeEventListener("wb-api-keys-changed", changed);
      void subscription.then(unlisten => unlisten()).catch(() => {});
    };
  }, [remote, reload]);

  const run: QuotaAction = async (command, args) => {
    if (action.current) throw new Error("请等待当前操作完成");
    action.current = true;
    setBusy(true);
    try {
      await invoke(command, args);
      await reload();
      showToast(command === "quota_refresh" ? "查询完成，请查看服务商状态。" : "已保存。");
    } catch (e) {
      showToast(quotaError(e));
      throw e;
    } finally { action.current = false; setBusy(false); }
  };
  const provider = data?.providers.find(item => item.provider === selected);
  const [history, setHistory] = useState<HistoryReport>();
  const [historyError, setHistoryError] = useState("");
  const [historyRetry, setHistoryRetry] = useState(0);
  const sampledAt = provider?.snapshot.lastUpdated;
  useEffect(() => {
    if (page !== "history") return;
    let active = true;
    setHistoryError("");
    void invoke<HistoryReport>("quota_history", { provider: selected }).then(report => {
      if (active) setHistory(report);
    }).catch(e => { if (active) setHistoryError(quotaError(e)); });
    return () => { active = false; };
  }, [page, selected, sampledAt, historyRetry]);

  return <section className="usage-center" aria-label="用量中心">
    <header className="uc-heading">
      <span className="uc-heading-icon"><Icon name="chart" size={24} /></span>
      <div><h1>用量中心</h1><p>工作台 Token 账本与服务商额度管理</p></div>
    </header>
    <nav className="uc-tabs" aria-label="用量中心页面">
      {pages.map(([id, label]) => <button key={id} aria-current={page === id ? "page" : undefined}
        onClick={() => setPage(id)}>{label}</button>)}
    </nav>
    <div hidden={remote} className="uc-body">
      <p className="uc-intro">统计 Chat / Work 自定义 API 中已返回 Token 用量的调用。官网版和未返回用量的调用不计入。</p>
      <UsageLedger initializing={initializing} />
    </div>
    {remote && <div className="uc-body">
      {error && <div className="uc-message" role="alert">{error}<button className="btn btn-soft btn-sm" onClick={() => void reload()}>重试读取</button></div>}
      {!data && !error && <p className="uc-empty" role="status">正在读取服务商额度…</p>}
      {page === "providers" && data && <>
        <p className="uc-intro">余额与套餐额度按服务商和币种分开显示。开启自动监测后，工作台运行期间会后台查询。</p>
        <div className="uc-provider-grid" role="group" aria-label="选择服务商">
          {data.providers.map(item => {
            const snapshot = item.snapshot;
            const balances = snapshot.monetaryBalances;
            const quota = snapshot.quotaWindows.find(q => q.remainingPercent != null);
            return <button key={item.provider} className="uc-panel uc-provider-card" aria-pressed={selected === item.provider} onClick={() => setSelected(item.provider)}>
              <span className="uc-row"><strong>{usageProviders[item.provider]}</strong>
                <span className={`uc-badge uc-${item.health}`}>{statusNames[snapshot.status]}</span></span>
              <span className="uc-provider-value">{balances.length === 1 ? `${usageNumber(balances[0].available)} ${balances[0].kind === "credits" ? "点" : balances[0].currency}`
                : balances.length > 1 ? `${balances.length} 项余额` : quota ? `剩余 ${usageNumber(quota.remainingPercent)}%` : "—"}</span>
              <span className="uc-muted">{snapshot.source === "local_cache" && snapshot.lastUpdated ? "上次缓存" : item.kind === "cli" ? "本机 CLI" : "服务商接口"}
                {data.monitors[item.provider] ? " · 自动监测" : ""}</span>
            </button>;
          })}
        </div>
        {provider && <ProviderDetail item={provider} data={data} busy={busy} run={run} />}
      </>}
      {page === "history" && data && <>
        <div className="uc-fields uc-panel"><label>历史服务商<select aria-label="历史服务商" value={selected} onChange={e => setSelected(e.target.value as ProviderId)}>
          {data.providers.map(item => <option value={item.provider} key={item.provider}>{usageProviders[item.provider]}</option>)}
        </select></label><span className="uc-muted">最近 31 天 · 本机采样</span></div>
        {historyError && <div className="uc-message" role="alert">{historyError}
        <button className="btn btn-soft btn-sm" onClick={() => setHistoryRetry(v => v + 1)}>重试历史</button>
      </div>}
      {history?.provider === selected ? <QuotaHistory report={history} /> :
        !historyError && <p className="uc-empty" role="status">正在读取额度历史…</p>}
      </>}
      {page === "alerts" && data && <>
        <section className="uc-panel"><h2>提醒规则</h2>
          <p className="uc-muted">刷新取得有效数据后检查规则。余额阈值按返回的币种分别比较。</p>
          {data.rules.map(rule => <RuleEditor key={`${rule.id}:${rule.threshold}:${rule.enabled}`} rule={rule} busy={busy} run={run} />)}
        </section>
        <section className="uc-panel"><h2>最近提醒</h2>{data.events.length ? <ul className="uc-events">
          {data.events.map(event => <li key={event.id}><span>{event.message}</span><time dateTime={event.createdAt}>{usageDateTime(event.createdAt)}</time></li>)}
        </ul> : <p className="uc-empty">暂无提醒。</p>}</section>
      </>}
      {page === "settings" && <>
        <section className="uc-panel"><h2>共用 API Key</h2><p className="uc-muted">与 Chat / Work 共用本机加密凭据。此处保存或删除会同时应用到 Chat / Work。</p>
          <AgentProviderSettings />
        </section>
        {data && (["glm", "qwen"] as const).map(id => <ExtraCredential provider={id} key={id} busy={busy}
          configured={!!data.providers.find(item => item.provider === id)?.[id === "glm" ? "codingConfigured" : "accountConfigured"]} run={run} />)}
        <section className="uc-panel"><h2>Codex / Grok 本机登录</h2><p className="uc-muted">在各自 CLI 中登录，然后在「服务商额度」刷新。工作台只读查询当前登录对应的额度。</p></section>
      </>}
    </div>}
  </section>;
}

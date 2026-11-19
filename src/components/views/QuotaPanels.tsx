import { useEffect, useId, useState, type FormEvent } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Icon } from "../../lib/icons";
import { quotaError, quotaPeriod, quotaUsedPercent, usageDateTime, usageNumber, usageProviders } from "../../lib/usageCenter";
import type { AlertProviderId, AlertRule, CenterData, HistoryReport, MonetaryBalance, ProviderId, ProviderOverview, QuotaWindow } from "../../lib/quotaTypes";

export type QuotaAction = (command: string, args: Record<string, unknown>) => Promise<void>;
const sources = { official_api: "服务商接口", cli: "本机 CLI", cli_auth: "本机登录", local_cache: "本机缓存" };
const metricNames: Record<string, string> = {
  "balance.available.CNY": "中国区可用余额（CNY）",
  "balance.available.USD": "国际区可用余额（USD）",
  "quota.weekly.remaining_percent": "每周可用额度 (%)",
  "quota.subscription.remaining_percent": "最低可用额度 (%)",
};
const operators = { lt: "<", lte: "≤", gt: ">", gte: "≥" };

function QuotaLine({ quota, now }: { quota: QuotaWindow; now: number }) {
  const expires = quota.id.startsWith("pkg-");
  const reset = quota.resetAt ? Date.parse(quota.resetAt) : NaN;
  const minutes = Math.ceil((reset - now) / 60_000);
  const resetHint = minutes <= 0 ? (expires ? "已到期 · 刷新确认" : "已到重置时间 · 刷新确认") : minutes >= 1440 ?
    `约 ${Math.floor(minutes / 1440)} 天 ${Math.floor(minutes % 1440 / 60)} 小时后` :
    minutes >= 60 ? `约 ${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟后` : `约 ${minutes} 分钟后`;
  const used = quotaUsedPercent(quota);
  const period = quotaPeriod(quota);
  const tone = used == null ? undefined : used >= 90 ? "red" : used >= 70 ? "yellow" : "green";
  return <div className="uc-quota">
    <div className="uc-row">
      <div className="uc-window-title"><strong>{quota.label}</strong>{period && period !== quota.label && <span className="uc-badge">{period}</span>}</div>
      <span className="uc-window-percent">{used == null ? "用量未返回" : `已用 ${usageNumber(used)}%`}</span>
    </div>
    {used != null && <progress data-tone={tone} value={used} max={100}
      aria-label={`${quota.label}${period && period !== quota.label ? " · " + period : ""} 已用额度`} />}
    {(quota.used != null || quota.limit != null) && <div className="uc-muted">
      已用 {usageNumber(quota.used)} / {usageNumber(quota.limit)} {quota.unit === "tokens" ? "Token" : quota.unit === "times" ? "次" : quota.unit}
    </div>}
    {Number.isFinite(reset) ? <div className="uc-reset">
      <span className="uc-badge">{expires ? "资源包到期" : "重置时间"}</span><time dateTime={quota.resetAt}>{usageDateTime(reset)}</time><span>{resetHint}</span>
    </div> : <div className="uc-muted">{expires ? "到期时间未返回" : "重置时间未返回"}</div>}
  </div>;
}

const subscriptionLinks: Partial<Record<ProviderId, { label: string; url: string; detail: string }>> = {
  codex: { label: `${usageProviders.codex} 订阅用量`, url: "https://chatgpt.com/codex/settings/usage", detail: "显示当前 ChatGPT 套餐返回的额度窗口。" },
  grok: { label: "Grok 订阅用量", url: "https://grok.com/?_s=usage", detail: "显示当前 Grok 订阅返回的额度窗口，额外 Credits 单列。" },
  kimi: { label: "Kimi Code 控制台", url: "https://www.kimi.com/code/console", detail: "Kimi Code 与会员共享订阅额度。可用周期与重置时间以当前账户控制台为准。" },
  qwen: { label: "Token Plan 用量", url: "https://platform.qianwenai.com/home/analytics/token-plan/individual", detail: "Token Plan 月度 Credits、重置时间和加油包以千问平台用量分析为准。" },
};
const apiBilling = {
  codex: { label: "OpenAI API 用量", url: "https://platform.openai.com/usage" },
  grok: { label: "xAI API 控制台", url: "https://console.x.ai/" },
  gemini: { label: "Google AI Studio 账单", url: "https://aistudio.google.com/billing" },
};

export function QuotaLink({ url, children }: { url: string; children: string }) {
  const [error, setError] = useState("");
  return <div className="uc-actions">
    <button className="btn btn-soft btn-sm" onClick={() => {
      setError("");
      void openUrl(url).catch(e => setError(quotaError(e)));
    }}>{children}</button>
    {error && <span className="uc-muted" role="alert">{error}</span>}
  </div>;
}

function Balances({ balances, label = "可用余额" }: { balances: MonetaryBalance[]; label?: string }) {
  return <div className="uc-balances">{balances.map((balance, index) => <div className="uc-inset" key={balance.currency + index}>
    <span className="uc-muted">{balance.kind === "credits" ? "可用 Credits" : label}</span>
    <strong>{usageNumber(balance.available)} {balance.kind === "credits" ? "Credits" : balance.currency}</strong>
    <div className="uc-muted">{[
      balance.cash == null ? null : `现金 ${usageNumber(balance.cash)}`,
      balance.granted == null ? null : `赠送 ${usageNumber(balance.granted)}`,
      balance.voucher == null ? null : `代金券 ${usageNumber(balance.voucher)}`,
    ].filter(Boolean).join(" · ")}</div>
  </div>)}</div>;
}

function QuotaGroups({ item, onManage }: { item: ProviderOverview; onManage: () => void }) {
  const { provider, snapshot: snap } = item;
  const isCli = provider === "codex" || provider === "grok";
  const subscription = subscriptionLinks[provider];
  const resets = snap.subscriptionResets;
  const creditBalances = snap.monetaryBalances.filter(balance => balance.kind === "credits");
  const apiBalances = snap.monetaryBalances.filter(balance => balance.kind !== "credits");
  const creditWindows = snap.quotaWindows.filter(q => q.id === "credits");
  const quotaWindows = snap.quotaWindows.filter(q => q.id !== "credits");
  const [now, setNow] = useState(Date.now);
  const hasReset = snap.quotaWindows.some(q => q.resetAt);
  useEffect(() => {
    if (!hasReset) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [hasReset]);
  const windows = (rows: QuotaWindow[]) => <div className="uc-balances">
    {[...rows].sort((a, b) => (a.windowMinutes ?? Infinity) - (b.windowMinutes ?? Infinity)).map((q, index) => <QuotaLine key={`${q.id}:${index}`} quota={q} now={now} />)}
  </div>;
  return <div className={`uc-quota-groups${isCli ? " uc-quota-groups-cli" : ""}`}>
    {subscription && <section className="uc-quota-group uc-quota-group-wide" aria-label="订阅额度">
      <div className="uc-section-head"><h3>订阅额度</h3><p>{subscription.detail}</p></div>
      {isCli && (quotaWindows.length > 0 ? windows(quotaWindows) : <p className="uc-empty">尚未取得独立的订阅额度窗口。</p>)}
      <QuotaLink url={subscription.url}>{subscription.label}</QuotaLink>
    </section>}
    {provider === "codex" && <section className="uc-quota-group uc-quota-group-wide" aria-label="订阅重置卡">
      <h3>订阅重置卡</h3>
      {resets ? <>
        <strong>可用 {usageNumber(resets.availableCount)} 次</strong>
        {resets.availableCount > 0 && (resets.expirations?.length ? <ul className="uc-reset-expirations">
          {resets.expirations.map((date, index) => <li key={date + index}>到期 <time dateTime={date}>{usageDateTime(date)}</time></li>)}
        </ul> : <p className="uc-muted">来源未返回到期明细。</p>)}
      </> : <p className="uc-empty">暂未读取到重置卡数据。</p>}
      <QuotaLink url={subscriptionLinks.codex!.url}>查看官方重置卡</QuotaLink>
    </section>}
    {isCli && <section className="uc-quota-group" aria-label="额外 Credits">
      <div className="uc-section-head"><h3>额外 Credits</h3><p>单独显示账户返回的额外点数。</p></div>
      {creditBalances.length > 0 ? <Balances balances={creditBalances} /> : <p className="uc-empty">来源未返回独立余额。</p>}
      {provider === "codex" && creditWindows.length > 0 && windows(creditWindows)}
      <QuotaLink url={subscription!.url}>查看官方 Credits</QuotaLink>
    </section>}
    {provider === "grok" && creditWindows.length > 0 && <section className="uc-quota-group uc-quota-group-wide" aria-label="其他 CLI 额度窗口">
      <h3>其他 CLI 额度窗口</h3><p className="uc-muted">来源未明确区分这项窗口属于套餐还是额外点数。</p>{windows(creditWindows)}
    </section>}
    {provider === "glm" && quotaWindows.length > 0 && <section className="uc-quota-group" aria-label="GLM 套餐与资源">
      <h3>套餐与资源包</h3>{windows(quotaWindows)}
    </section>}
    <section className="uc-quota-group" aria-label="API Key 与按量用量">
      <div className="uc-section-head"><h3>API Key 与按量用量</h3>
        <p>{isCli ? "API 项目独立计量，账单与密钥由 API 控制台管理。" :
          provider === "qwen" ? "同一阿里云账户的 AccessKey 用于读取费用中心余额和百炼资源包。工作台调用 Token 可在「本地用量」筛选千问Qwen。" : "用于工作台 Chat / Work 的按量 API 账户。"}</p></div>
      {!isCli && (apiBalances.length > 0 ? <Balances balances={apiBalances} label={provider === "qwen" ? "阿里云账户可用额度" : undefined} /> :
        <p className="uc-empty">{provider === "qwen" ? "暂无阿里云账户余额，请在凭据管理配置 AccessKey 后刷新。" : "暂无按量账户余额。"}</p>)}
      {provider === "qwen" && quotaWindows.length > 0 && <><h3>百炼资源包</h3>{windows(quotaWindows)}</>}
      {isCli ? <QuotaLink url={apiBilling[provider].url}>{apiBilling[provider].label}</QuotaLink> :
        <button className="btn btn-soft btn-sm" onClick={onManage}>{provider === "qwen" ? "管理百炼凭据" : "管理 API Key"}</button>}
    </section>
  </div>;
}

export function ProviderDetail({ item, data, busy, run, onManage }: {
  item: ProviderOverview; data: CenterData; busy: boolean; run: QuotaAction; onManage: () => void;
}) {
  const { provider, snapshot: snap } = item;
  const auto = data.monitors[provider] ?? false;
  const next = data.nextRefresh[provider];
  const networkBackoff = data.networkBackoff?.includes(provider);
  return <section className="uc-panel uc-provider-detail">
    <div className="uc-row uc-provider-heading">
      <div><h2>{usageProviders[provider]} 额度详情</h2>
        <div className="uc-muted">{sources[snap.source]} · 最近采样 {usageDateTime(snap.lastUpdated)}{snap.plan?.name ? ` · ${snap.plan.name}` : ""}</div>
      </div>
      <div className="uc-actions">
        {item.kind === "cli" && <button className="btn btn-soft btn-sm" onClick={onManage}>管理 CLI 登录</button>}
        <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => void run("quota_refresh", { provider }).catch(() => {})}>
        <Icon name="refresh" size={16} />{busy ? "处理中…" : "刷新此服务商"}
        </button>
      </div>
    </div>
    <div className="uc-monitor">
      <label><input type="checkbox" checked={auto} disabled={busy} onChange={e => void run("quota_monitor", { provider, enabled: e.target.checked }).catch(() => {})} />自动监测</label>
      <span className="uc-muted">{!auto ? "仅手动刷新" : next === null ? "自动刷新已暂停，可手动重试" :
        next ? `${networkBackoff ? "网络连接异常，已延长重试间隔 · " : ""}下次检查 ${usageDateTime(next)}` : "等待后台检查"}</span>
    </div>
    {snap.debugNote && !snap.error && <p className="uc-muted">{snap.debugNote}</p>}
    {snap.error && <p className="uc-message" role="status">{snap.error.message}</p>}
    <QuotaGroups item={item} onManage={onManage} />
  </section>;
}

export function QuotaHistory({ report }: { report: HistoryReport }) {
  const now = Date.now();
  const points = report.series.filter(p => p.available != null && p.currency === report.currency);
  const first = points[0], last = points[points.length - 1];
  // Downsample display geometry. Summaries use every recorded sample.
  const shown = points.filter((_, i) => i % Math.max(1, Math.ceil(points.length / 360)) === 0 || i === points.length - 1);
  const high = Math.max(1, ...shown.map(p => p.available!));
  const low = Math.min(0, ...shown.map(p => p.available!));
  const start = first ? Date.parse(first.recordedAt) : 0;
  const span = Math.max(1, last ? Date.parse(last.recordedAt) - start : 0);
  const trace = shown.map(p => `${((Date.parse(p.recordedAt) - start) / span * 800).toFixed(1)},${(128 - (p.available! - low) / (high - low) * 120).toFixed(1)}`).join(" ");
  const amount = (value: number | null) => value == null ? "—" : `${usageNumber(value)} ${report.currency ?? ""}`;
  return <section className="uc-panel">
    <h2>{usageProviders[report.provider]} 额度历史</h2>
    <p className="uc-muted">按本机快照计算余额变化和减少额。预计用尽时间会随充值、套餐重置和使用节奏变化。</p>
    {points.length > 0 ? <>
      <div className="uc-balances">
        {([["近 24 小时", report.day], ["近 7 天", report.week], ["近 30 天", report.month]] as const).map(([label, summary]) =>
          <div className="uc-inset" key={label}><strong>{label}</strong>
            <span>余额变化 {amount(summary.delta)}</span><span>减少额 {amount(summary.spend)}</span>
            <small>日均减少 {amount(summary.averageDailySpend)} · 预计用尽 {usageDateTime(summary.estimatedExhaustion)}</small>
          </div>)}
      </div>
      {first && last && shown.length > 1 && <div className="uc-history-plot">
        <svg role="img" aria-label={`可用余额走势，从 ${amount(first.available)} 到 ${amount(last.available)}`}
          viewBox="0 0 800 132" preserveAspectRatio="none"><path d="M0 128 H800 M0 68 H800 M0 8 H800" /><polyline points={trace} /></svg>
        <div className="uc-row uc-muted"><span>{usageDateTime(first.recordedAt)}</span><span>{usageDateTime(last.recordedAt)}</span></div>
      </div>}
    </> : <p className="uc-empty">暂无余额历史。</p>}
    {report.quotas.length > 0 && <div className="uc-balances">{report.quotas.map(quota => <div className="uc-history-quota" key={quota.windowId}>
      <QuotaLine quota={{ id: quota.windowId, label: quota.label, remainingPercent: quota.remainingPercent ?? undefined, resetAt: quota.resetAt ?? undefined }} now={now} />
      {quota.estimatedExhaustion && <small>预计用尽 {usageDateTime(quota.estimatedExhaustion)}</small>}
    </div>)}</div>}
  </section>;
}

type RuleControls = { busy: boolean; run: QuotaAction };

export function ProviderRuleCard({ provider, rules, busy, run }: RuleControls & {
  provider: AlertProviderId; rules: AlertRule[];
}) {
  const balances = rules.filter(rule => rule.metric.startsWith("balance.available."));
  const subscriptions = rules.filter(rule => rule.metric.startsWith("quota."));
  const subscriptionLink = provider === "gemini" || provider === "custom" ? undefined : subscriptionLinks[provider];
  const [selected, setSelected] = useState<"api" | "subscription">(
    subscriptions.length && !balances.length ? "subscription" : "api",
  );
  const id = useId();
  const options: { type: "api" | "subscription"; name: string; metric: string; rules: AlertRule[] }[] = [
    { type: "api", name: "API", metric: "可用余额", rules: balances },
  ];
  if (subscriptions.length || subscriptionLink) {
    options.push({ type: "subscription", name: "订阅", metric: "可用额度", rules: subscriptions });
  }
  const billing = provider === "codex" || provider === "grok" || provider === "gemini" ? apiBilling[provider] : undefined;
  return <section className="uc-panel uc-rule-card" aria-labelledby={`${id}-name`}>
    <div className="uc-row">
      <h3 id={`${id}-name`}>{usageProviders[provider]}</h3>
      <div className="uc-pills" role="group" aria-label="阈值类型">
        {options.map(({ type, name, metric }) => <button key={type} type="button" className="uc-pill"
          aria-pressed={selected === type} aria-controls={`${id}-${type}`} onClick={() => setSelected(type)}>{name} · {metric}</button>)}
      </div>
    </div>
    {options.map(({ type, rules }) => <div key={type} id={`${id}-${type}`} hidden={selected !== type}>
      {rules.length ? rules.map(rule => <RuleEditor key={rule.id} rule={rule} busy={busy} run={run} />) : <div className="uc-rule-unavailable">
        <p className="uc-muted">{provider === "custom" ? "中国区 CNY、国际区 USD。可用余额由网关控制台提供，工作台暂无法自动读取。" :
          type === "api" ? "国际区 USD。工作台暂无法自动读取可用余额，请在服务商控制台查看。" :
          "工作台暂无法自动读取订阅可用额度，请在服务商控制台查看。"}</p>
        {type === "api" && billing && <QuotaLink url={billing.url}>{billing.label}</QuotaLink>}
        {type === "subscription" && subscriptionLink && <QuotaLink url={subscriptionLink.url}>{subscriptionLink.label}</QuotaLink>}
      </div>}
    </div>)}
  </section>;
}

function RuleEditor({ rule, busy, run }: RuleControls & { rule: AlertRule }) {
  const [threshold, setThreshold] = useState(String(rule.threshold));
  const [enabled, setEnabled] = useState(rule.enabled);
  const changed = Number(threshold) !== rule.threshold || enabled !== rule.enabled;
  const metric = metricNames[rule.metric] ?? rule.metric;
  const name = `${usageProviders[rule.provider]} ${metric}`;
  return <form className="uc-rule" onSubmit={e => {
    e.preventDefault();
    void run("quota_rule", { id: rule.id, threshold: Number(threshold), enabled }).catch(() => {});
  }}>
    <div><strong>{metric}</strong><small>{operators[rule.operator]} 阈值 · 间隔 {rule.cooldownMinutes} 分钟</small></div>
    <label className="uc-toggle"><input type="checkbox" aria-label={`${name} 启用提醒`} checked={enabled} onChange={e => setEnabled(e.target.checked)} />启用</label>
    <label><span className="visually-hidden">阈值</span><input type="number" aria-label={`${name} 提醒阈值`} min={0} step="any"
      max={rule.metric.includes("percent") ? 100 : undefined} required value={threshold} onChange={e => setThreshold(e.target.value)} /></label>
    <button className="btn btn-soft btn-sm" disabled={busy || !changed || !threshold.trim()}>保存</button>
  </form>;
}

export function ExtraCredential({ provider, configured, codingRegion, busy, run }: {
  provider: "glm" | "qwen"; configured: boolean; codingRegion?: "cn" | "global"; busy: boolean; run: QuotaAction;
}) {
  const [id, setId] = useState("");
  const [key, setKey] = useState("");
  const [draftRegion, setDraftRegion] = useState<"cn" | "global">();
  const region = draftRegion ?? codingRegion ?? "cn";
  const account = provider === "qwen";
  const slot = account ? "account" : "coding";
  const clear = () => { setId(""); setKey(""); setDraftRegion(undefined); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run("quota_credential", { provider, slot, secret: account ? id.trim() + "\n" + key.trim() : key.trim(), region: account ? null : region }).then(clear).catch(() => {});
  };
  return <form className="uc-panel" onSubmit={submit}>
    <div className="uc-row"><h2>{account ? "千问Qwen · 百炼账单凭据" : "智谱GLM · Coding Plan"}</h2><span className="uc-badge">{configured ? "已配置" : "待配置"}</span></div>
    <p className="uc-muted">{account ? "使用与百炼 API Key 同一账户下、具备费用中心读取权限的阿里云 AccessKey。保存后到「服务商额度 → 千问Qwen」刷新。" : "使用独立的 Coding Plan Key 读取套餐额度。"}</p>
    <div className="uc-fields uc-credential-fields">
      {!account && <label>套餐密钥地域<select aria-label="Coding Plan 密钥地域" value={region} disabled={busy}
        onChange={e => setDraftRegion(e.target.value as "cn" | "global")}><option value="cn">中国</option><option value="global">国际</option></select></label>}
      {account && <label>AccessKey ID<input required type="password" autoComplete="off" value={id} maxLength={256} onChange={e => setId(e.target.value)} /></label>}
      <label>{account ? "AccessKey Secret" : "Coding Plan Key"}<input required type="password" autoComplete="off" value={key} maxLength={1024} onChange={e => setKey(e.target.value)} /></label>
      <div className="uc-actions"><button className="btn btn-primary btn-sm" disabled={busy || !key.trim() || (account && !id.trim())}>加密保存</button>
      <button className="btn btn-ghost btn-sm" type="button" disabled={busy || !configured} onClick={() => {
        if (window.confirm(`删除本机保存的 ${account ? "阿里云 AccessKey" : "GLM Coding Plan Key"}？`)) {
          void run("quota_credential", { provider, slot, secret: null }).then(clear).catch(() => {});
        }
      }}>删除凭据</button></div>
    </div>
  </form>;
}

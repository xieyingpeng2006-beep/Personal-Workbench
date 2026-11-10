import { useState, type FormEvent } from "react";
import { Icon } from "../../lib/icons";
import { usageDateTime, usageNumber, usageProviders } from "../../lib/usageCenter";
import type { AlertRule, CenterData, HistoryReport, ProviderOverview, QuotaWindow } from "../../lib/quotaTypes";

export type QuotaAction = (command: string, args: Record<string, unknown>) => Promise<void>;
const sources = { official_api: "服务商接口", cli: "本机 CLI", cli_auth: "本机登录", local_cache: "本机缓存" };
const metricNames: Record<string, string> = {
  "balance.available": "可用余额", "quota.weekly.remaining_percent": "每周剩余额度 (%)", "quota.credits.remaining_percent": "剩余额度 (%)",
};
const operators = { lt: "<", lte: "≤", gt: ">", gte: "≥" };

function QuotaLine({ quota }: { quota: QuotaWindow }) {
  const remaining = quota.remainingPercent ?? (quota.usedPercent == null ? undefined : 100 - quota.usedPercent);
  const percent = remaining == null ? undefined : Math.min(100, Math.max(0, remaining));
  return <div className="uc-quota">
    <div className="uc-row"><strong>{quota.label}</strong><span>{percent == null ? "剩余 —" : `剩余 ${usageNumber(percent)}%`}</span></div>
    {percent != null && <progress value={percent} max={100} aria-label={`${quota.label} 剩余额度`} />}
    {(quota.used != null || quota.limit != null) && <div className="uc-muted">
      已用 {usageNumber(quota.used)} / {usageNumber(quota.limit)} {quota.unit === "tokens" ? "Token" : quota.unit === "times" ? "次" : ""}
    </div>}
    <div className="uc-muted">{quota.windowMinutes ? `${usageNumber(quota.windowMinutes / 60)} 小时窗口 · ` : ""}重置 {usageDateTime(quota.resetAt)}</div>
  </div>;
}

export function ProviderDetail({ item, data, busy, run }: {
  item: ProviderOverview; data: CenterData; busy: boolean; run: QuotaAction;
}) {
  const { provider, snapshot: snap } = item;
  const auto = data.monitors[provider] ?? false;
  const next = data.nextRefresh[provider];
  return <section className="uc-panel uc-provider-detail">
    <div className="uc-row">
      <div><h2>{usageProviders[provider]} 额度详情</h2>
        <div className="uc-muted">{sources[snap.source]} · 最近采样 {usageDateTime(snap.lastUpdated)}{snap.plan?.name ? ` · ${snap.plan.name}` : ""}</div>
      </div>
      <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => void run("quota_refresh", { provider }).catch(() => {})}>
        <Icon name="refresh" size={16} />{busy ? "处理中…" : "刷新此服务商"}
      </button>
    </div>
    <div className="uc-monitor">
      <label><input type="checkbox" checked={auto} disabled={busy} onChange={e => void run("quota_monitor", { provider, enabled: e.target.checked }).catch(() => {})} />自动监测</label>
      <span className="uc-muted">{!auto ? "仅手动刷新" : next ? `下次检查 ${usageDateTime(next)}` : next === null ? "自动刷新已暂停，可手动重试" : "等待后台检查"}</span>
    </div>
    {snap.debugNote && !snap.error && <p className="uc-muted">{snap.debugNote}</p>}
    {snap.error && <p className="uc-message" role="status">{snap.error.message}</p>}
    {snap.monetaryBalances.length > 0 && <div className="uc-balances">
      {snap.monetaryBalances.map((balance, index) => <div className="uc-inset" key={balance.currency + index}>
        <span className="uc-muted">{balance.kind === "credits" ? "账户点数" : "可用余额"}</span>
        <strong>{usageNumber(balance.available)} {balance.kind === "credits" ? "点" : balance.currency}</strong>
        <div className="uc-muted">{[
          balance.cash == null ? null : `现金 ${usageNumber(balance.cash)}`,
          balance.granted == null ? null : `赠送 ${usageNumber(balance.granted)}`,
          balance.voucher == null ? null : `代金券 ${usageNumber(balance.voucher)}`,
        ].filter(Boolean).join(" · ")}</div>
      </div>)}
    </div>}
    {snap.quotaWindows.length > 0 && <div className="uc-balances">{snap.quotaWindows.map(q => <QuotaLine key={q.id} quota={q} />)}</div>}
    {!snap.quotaWindows.length && !snap.monetaryBalances.length && <p className="uc-empty">暂无额度数据。配置凭据后刷新此服务商。</p>}
  </section>;
}

export function QuotaHistory({ report }: { report: HistoryReport }) {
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
    {report.quotas.length > 0 && <div className="uc-balances">{report.quotas.map(quota => <div className="uc-inset" key={quota.windowId}>
      <strong>{quota.label}</strong><span>剩余 {quota.remainingPercent == null ? "—" : usageNumber(quota.remainingPercent) + "%"}</span>
      <small>预计用尽 {usageDateTime(quota.estimatedExhaustion)} · 重置 {usageDateTime(quota.resetAt)}</small>
    </div>)}</div>}
  </section>;
}

export function RuleEditor({ rule, busy, run }: { rule: AlertRule; busy: boolean; run: QuotaAction }) {
  const [threshold, setThreshold] = useState(String(rule.threshold));
  const [enabled, setEnabled] = useState(rule.enabled);
  const changed = Number(threshold) !== rule.threshold || enabled !== rule.enabled;
  return <form className="uc-rule" onSubmit={e => {
    e.preventDefault();
    void run("quota_rule", { id: rule.id, threshold: Number(threshold), enabled }).catch(() => {});
  }}>
    <div><strong>{usageProviders[rule.provider]}</strong><small>{metricNames[rule.metric] ?? rule.metric} {operators[rule.operator]} 阈值 · 间隔 {rule.cooldownMinutes} 分钟</small></div>
    <label className="uc-toggle"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />启用</label>
    <label>阈值<input type="number" aria-label={`${usageProviders[rule.provider]} 提醒阈值`} min={0} step="any"
      max={rule.metric.includes("percent") ? 100 : undefined} required value={threshold} onChange={e => setThreshold(e.target.value)} /></label>
    <button className="btn btn-soft btn-sm" disabled={busy || !changed || !threshold.trim()}>保存</button>
  </form>;
}

export function ExtraCredential({ provider, configured, busy, run }: {
  provider: "glm" | "qwen"; configured: boolean; busy: boolean; run: QuotaAction;
}) {
  const [id, setId] = useState("");
  const [key, setKey] = useState("");
  const account = provider === "qwen";
  const slot = account ? "account" : "coding";
  const clear = () => { setId(""); setKey(""); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run("quota_credential", { provider, slot, secret: account ? id.trim() + "\n" + key.trim() : key.trim() }).then(clear).catch(() => {});
  };
  return <form className="uc-panel" onSubmit={submit}>
    <div className="uc-row"><h2>{account ? "千问 · 阿里云账户" : "GLM · Coding Plan"}</h2><span className="uc-badge">{configured ? "已配置" : "待配置"}</span></div>
    <p className="uc-muted">{account ? "用阿里云 AccessKey 查询所授权账户的余额和资源包。该账户与 Chat / Work 的千问账号可能不同。" : "使用独立的 Coding Plan Key 读取套餐额度。"}</p>
    <div className="uc-fields">
      {account && <label>AccessKey ID<input required type="password" autoComplete="off" value={id} maxLength={256} onChange={e => setId(e.target.value)} /></label>}
      <label>{account ? "AccessKey Secret" : "Coding Plan Key"}<input required type="password" autoComplete="off" value={key} maxLength={1024} onChange={e => setKey(e.target.value)} /></label>
      <button className="btn btn-primary btn-sm" disabled={busy || !key.trim() || (account && !id.trim())}>加密保存</button>
      <button className="btn btn-ghost btn-sm" type="button" disabled={busy || !configured} onClick={() => {
        if (window.confirm(`删除本机保存的 ${account ? "阿里云 AccessKey" : "GLM Coding Plan Key"}？`)) {
          void run("quota_credential", { provider, slot, secret: null }).then(clear).catch(() => {});
        }
      }}>删除凭据</button>
    </div>
  </form>;
}

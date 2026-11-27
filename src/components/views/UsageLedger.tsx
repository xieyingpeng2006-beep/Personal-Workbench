import { useLocale } from "../../lib/locale";
import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getUsageCenterReport } from "../../lib/db";
import { exportUsageCsv } from "../../lib/export";
import { Icon } from "../../lib/icons";
import { AGENT_PROVIDERS } from "../../lib/agentProviders";
import type { UsageDay } from "../../lib/agentUsage";
import {
  loadUsageModelLabels, quotaError, totalTokens, usageBounds, usageIdentity, usageNumber,
  usageProviderLabel as providerLabel, usageRange, type UsageFilter,
} from "../../lib/usageCenter";

import { UsageEntriesDialog, UsageEntryTable } from "./UsageEntries";

type Report = Awaited<ReturnType<typeof getUsageCenterReport>>;
const rangeChoices = [7, 30, 90];

function DailyTrend({ days }: { days: UsageDay[] }) {
  const { t: ui } = useLocale();
  const [selected, setSelected] = useState(days.length - 1);
  const current = days[Math.min(selected, days.length - 1)];
  const max = Math.max(1, ...days.map(totalTokens));
  const compact = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });
  return <section className="uc-panel">
    <div className="uc-row">
      <h2>{ui("每日 Token", "Daily tokens")}</h2>
      <div className="uc-legend"><span>{ui("输入", "Input")}</span><span>{ui("输出", "Output")}</span></div>
    </div>
    <div className="uc-trend">
      <div className="uc-axis" aria-hidden="true"><span>{compact.format(max)}</span><span>{compact.format(max / 2)}</span><span>0</span></div>
      <div className="uc-bars" aria-hidden="true" onPointerLeave={() => setSelected(days.length - 1)}>
        {days.map((day, index) => <div className={"uc-bar" + (day === current ? " uc-bar-selected" : "")} key={day.day}
          onPointerEnter={() => setSelected(index)} onPointerDown={() => setSelected(index)}>
          <i style={{ height: (day.token_out / max * 100) + "%" }} />
          <i style={{ height: (day.token_in / max * 100) + "%" }} />
        </div>)}
      </div>
      <div className="uc-trend-dates"><span>{days[0].day}</span><span>{days[days.length - 1].day}</span></div>
    </div>
    <label className="uc-chart-detail">
      <input type="range" aria-label={ui("查看某天用量", "View usage for a day")} min={0} max={days.length - 1} value={Math.min(selected, days.length - 1)}
        disabled={days.length < 2} onChange={e => setSelected(Number(e.target.value))} />
      <span>{current.day} {ui("· 输入", "· Input")} {usageNumber(current.token_in)} {ui("· 输出", "· Output")} {usageNumber(current.token_out)} · {usageNumber(current.calls)} {ui("次", "calls")}</span>
    </label>
  </section>;
}

export function UsageLedger({ active, initialProvider = "" }: { active: boolean; initialProvider?: string }) {
  const { t: ui } = useLocale();
  const [modelLabel, setModelLabel] = useState(loadUsageModelLabels);
  useEffect(() => {
    const reload = () => setModelLabel(loadUsageModelLabels);
    window.addEventListener("wb-agent-model-catalog-changed", reload);
    window.addEventListener("storage", reload);
    return () => {
      window.removeEventListener("wb-agent-model-catalog-changed", reload);
      window.removeEventListener("storage", reload);
    };
  }, []);
  const [filter, setFilter] = useState<UsageFilter>(() => ({ ...usageRange(30), provider: initialProvider, model: "" }));
  const [period, setPeriod] = useState(30);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ key: string; value: Report }>();
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  const [pending, setPending] = useState(true);
  const [catalog, setCatalog] = useState<string[]>([]);
  const requestKey = JSON.stringify(filter);
  const report = result?.value;
  const changingFilter = result != null && result.key !== requestKey;
  const error = failure?.key === requestKey ? failure.message : "";
  const setQuery = (patch: Partial<UsageFilter>) => {
    setFailure(undefined);
    setFilter(previous => ({ ...previous, ...patch }));
  };

  useEffect(() => {
    if (!active) return;
    let watching = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      if (!watching) return;
      clearTimeout(timer);
      timer = setTimeout(() => setVersion(v => v + 1), 250);
    };
    const subscription = listen("llm-usage-updated", refresh);
    void subscription.catch(() => {});
    window.addEventListener("focus", refresh);
    return () => {
      watching = false;
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      void subscription.then(unlisten => unlisten()).catch(() => {});
    };
  }, [active]);
  useEffect(() => {
    if (!active) return;
    let current = true;
    setPending(true);
    void getUsageCenterReport(filter).then(value => {
      if (!current) return;
      setResult({ key: requestKey, value });
      setCatalog(value.catalog);
      setFailure(undefined);
    }).catch(e => { if (current) setFailure({ key: requestKey, message: quotaError(e) }); })
      .finally(() => { if (current) setPending(false); });
    return () => { current = false; };
  }, [active, filter, requestKey, version]);

  let rangeError = "";
  try { usageBounds(filter); } catch (e) { rangeError = quotaError(e); }
  const exportReport = () => {
    if (!report || changingFilter || rangeError) return;
    exportUsageCsv(`Token用量_${filter.from}_${filter.to}.csv`, [
      ["开始日期", "结束日期", "服务商", "模型", "调用次数", "输入 Token", "输出 Token", "总 Token"],
      ...report.models.map(row => [filter.from, filter.to, providerLabel(row.provider), usageIdentity(row.model).name,
        row.calls, row.token_in, row.token_out, totalTokens(row)]),
    ]);
  };
  const models = catalog.filter(model => !filter.provider || usageIdentity(model).provider === filter.provider);
  return <>
    <section className="uc-panel uc-filter" aria-label={ui("用量筛选", "Usage filters")}>
      <div className="uc-row">
        <div className="uc-pills" role="group" aria-label={ui("日期范围", "Date range")}>
          {rangeChoices.map(days => <button className="uc-pill" key={days} aria-pressed={period === days}
            onClick={() => { setPeriod(days); setQuery({ ...usageRange(days), model: "" }); }}>{ui("近", "Last")} {days} {ui("天", "days")}</button>)}
          <button className="uc-pill" aria-pressed={period === 0} onClick={() => setPeriod(0)}>{ui("自定义", "Custom")}</button>
        </div>
        <div className="uc-actions">
          <button className="btn btn-soft btn-sm" disabled={pending || !!rangeError} onClick={() => {
            setFailure(undefined);
            setVersion(v => v + 1);
          }}><Icon name="refresh" size={16} />{ui("刷新用量", "Refresh usage")}</button>
          <button className="btn btn-soft btn-sm" onClick={exportReport} disabled={changingFilter || !!rangeError || !report?.models.length}>{ui("导出模型汇总 CSV", "Export model summary CSV")}</button>
        </div>
      </div>
      <div className="uc-fields">
        {period === 0 && <>
          <label>{ui("起始日期", "Start date")}<input type="date" value={filter.from} onChange={e => setQuery({ from: e.target.value, model: "" })} /></label>
          <label>{ui("结束日期", "End date")}<input type="date" value={filter.to} onChange={e => setQuery({ to: e.target.value, model: "" })} /></label>
        </>}
        <label>{ui("服务商", "Provider")}<select aria-label={ui("服务商", "Provider")} value={filter.provider} onChange={e => setQuery({ provider: e.target.value, model: "" })}>
          <option value="">{ui("全部服务商", "All providers")}</option>
          {AGENT_PROVIDERS.map(({ id }) => <option key={id} value={id}>{providerLabel(id)}</option>)}
        </select></label>
        <label>{ui("模型", "Model")}<select aria-label={ui("模型", "Model")} value={filter.model} onChange={e => setQuery({ model: e.target.value })}>
          <option value="">{ui("全部模型", "All models")}</option>
          {models.map(model => <option key={model} value={model}>{providerLabel(usageIdentity(model).provider)} · {modelLabel(model)}</option>)}
        </select></label>
        {period !== 0 && <span className="uc-muted uc-date-summary">{filter.from} {ui("至", "to")} {filter.to}</span>}
      </div>
      <div className="uc-form-status uc-muted" role="status">
        {error && report ? ui("保留上次结果", "Showing previous results") : changingFilter ? (rangeError ? ui("保留上次结果", "Showing previous results") : ui("正在更新筛选结果…", "Updating filter results…")) :
          pending && report ? ui("正在刷新用量…", "Refreshing usage…") : ui("官网版和未返回用量的调用不计入。", "Website usage and calls without reported usage are excluded.")}
      </div>
    </section>
    {(rangeError || error) && <div className="uc-message" role="alert">{rangeError || error}
      {!rangeError && <button className="btn btn-soft btn-sm" onClick={() => { setFailure(undefined); setVersion(v => v + 1); }}>{ui("重试", "Retry")}</button>}
    </div>}
    {!report && !rangeError && !error && <div className="uc-panel uc-loading" role="status">{ui("正在读取用量…", "Loading usage…")}</div>}
    {report && <>
      <div className="uc-metrics">
        {[
          ["总 Token", totalTokens(report.totals), "chart"], ["输入 Token", report.totals.token_in, "arrow-r"],
          ["输出 Token", report.totals.token_out, "arrow-l"], ["已记录调用", report.totals.calls, "chat"],
        ].map(([label, value, icon]) => <div className="uc-panel uc-metric" key={label}><span><Icon name={String(icon)} size={16} />{label}</span><strong>{usageNumber(Number(value))}</strong></div>)}
      </div>
      <div className="uc-ledger-overview">
        <DailyTrend key={report.days[0].day + report.days[report.days.length - 1].day} days={report.days} />
        <section className="uc-panel">
          <h2>{ui("模型用量", "Model usage")}</h2>
          {report.models.length ? <div className="uc-table-scroll" tabIndex={0} aria-label={ui("模型用量表", "Model usage table")}>
            <table className="uc-table"><thead><tr><th>{ui("服务商 / 模型", "Provider / model")}</th><th>{ui("调用次数", "Calls")}</th><th>{ui("输入", "Input")}</th><th>{ui("输出", "Output")}</th><th>{ui("总 Token", "Total tokens")}</th></tr></thead>
              <tbody>{report.models.map(row => <tr key={row.model}><td title={usageIdentity(row.model).name}><small>{providerLabel(row.provider)}</small>{modelLabel(row.model)}</td>
                <td>{usageNumber(row.calls)}</td><td>{usageNumber(row.token_in)}</td><td>{usageNumber(row.token_out)}</td><td>{usageNumber(totalTokens(row))}</td></tr>)}</tbody></table>
          </div> : <p className="uc-empty">{ui("此范围内还没有 Token 记录。", "No token records in this range.")}</p>}
        </section>
      </div>
      {report.entries.length > 0 && <section className="uc-panel uc-entry-preview">
        <div className="uc-row uc-entry-preview-head">
          <div><h2>{ui("最近调用", "Recent calls")}</h2><p className="uc-muted">{ui("显示", "Showing")} {usageNumber(report.entries.length)} 条 · 共 {usageNumber(report.totals.calls)} 条</p></div>
          {report.totals.calls > report.entries.length && <button className="btn btn-soft btn-sm" disabled={changingFilter || !!rangeError}
            onClick={() => setDetailsOpen(true)}>{ui("查看全部调用", "View all calls")}</button>}
        </div>
        <div className="uc-table-scroll" tabIndex={0} aria-label={ui("最近调用表", "Recent calls table")}><UsageEntryTable entries={report.entries} modelLabel={modelLabel} /></div>
      </section>}
      {detailsOpen && !changingFilter && <UsageEntriesDialog filter={filter} total={report.totals.calls}
        revision={version} modelLabel={modelLabel} onClose={() => setDetailsOpen(false)} />}
    </>}
  </>;
}

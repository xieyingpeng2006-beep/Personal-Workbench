import { useEffect, useRef, useState } from "react";
import { getUsageDashboard } from "../lib/db";
import type { UsageDashboard } from "../lib/agentUsage";
import { useToday } from "../hooks/useToday";
import { listen } from "@tauri-apps/api/event";
import { Icon } from "../lib/icons";

const format = (n: number) => n.toLocaleString("zh-CN");
export function AgentUsage({ revision, defaultOpen = false, onClose }: { revision: number; defaultOpen?: boolean; onClose?: () => void }) {
  const [data, setData] = useState<UsageDashboard | null>(null);
  const [error, setError] = useState("");
  const [range, setRange] = useState<7 | 30>(7);
  const [retry, setRetry] = useState(0);
  const [open, setOpen] = useState(defaultOpen);
  const epoch = useRef(0);
  const today = useToday();
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen("llm-usage-updated", () => { if (active) setRetry(v => v + 1); })
      .then(off => { if (active) unlisten = off; else off(); }).catch(() => {});
    const focus = () => setRetry(v => v + 1);
    window.addEventListener("focus", focus);
    return () => { active = false; unlisten?.(); window.removeEventListener("focus", focus); };
  }, []);
  useEffect(() => {
    const id = ++epoch.current;
    void getUsageDashboard().then(value => { if (epoch.current === id) { setData(value); setError(""); } })
      .catch(() => { if (epoch.current === id) setError("用量读取失败"); });
    return () => { epoch.current++; };
  }, [revision, retry, today]);
  const days = data?.days.slice(-range) ?? [];
  const max = Math.max(1, ...days.map(d => d.token_in + d.token_out));
  return <section className="agent-usage-panel" aria-label="Token 用量">
    <header className="agent-usage-heading">
    <button className="agent-usage-toggle" aria-expanded={open} onClick={onClose ?? (() => setOpen(v => !v))}>
      <span>Token 用量</span><span>{data ? `${format(data.total.token_in + data.total.token_out)} 累计` : "读取中…"} <span aria-hidden="true">{open ? "▴" : "▾"}</span></span>
    </button>
    {onClose && <button type="button" className="icon-btn agent-tool-close" aria-label="关闭 Token 用量" title="关闭 Token 用量" onClick={onClose}><Icon name="close" size={16}/></button>}
    </header>
    {error && <div className="agent-usage-error" role="status">{error} <button className="btn btn-sm btn-ghost" onClick={() => setRetry(v => v + 1)}>重试</button></div>}
    {open && <div className="agent-usage-detail">
      <div className="agent-usage-totals">{([['近 7 天', data?.week], ['近 30 天', data?.month], ['累计消耗', data?.total]] as const).map(([label, value]) =>
        <div className="agent-usage-total" key={label}><span>{label}</span><strong>{value ? format(value.token_in + value.token_out) : "—"}</strong><small>Token</small></div>)}</div>
      <div className="agent-usage-chart-head"><div className="agent-usage-ranges" aria-label="图表时间范围">{([7, 30] as const).map(n => <button key={n} aria-pressed={range === n} onClick={() => setRange(n)}>{n} 天</button>)}</div><span><i className="usage-input" />输入 <i className="usage-output" />输出</span></div>
      <div className="agent-usage-chart" role="list" aria-label={`最近 ${range} 天每日 Token 消耗`} style={{ gridTemplateColumns: `repeat(${range}, minmax(0, 1fr))` }}>
        {days.map(d => <div className="agent-usage-column" role="listitem" key={d.day} tabIndex={0}
          aria-label={`${d.day}：输入 ${format(d.token_in)}，输出 ${format(d.token_out)}，共 ${format(d.token_in + d.token_out)} Token`}
          title={`${d.day}\n输入 ${format(d.token_in)} · 输出 ${format(d.token_out)}\n合计 ${format(d.token_in + d.token_out)} Token`}>
          <div className="agent-usage-bars"><span className="usage-output" style={{ height: `${d.token_out / max * 100}%` }} /><span className="usage-input" style={{ height: `${d.token_in / max * 100}%` }} /></div>
          <small>{range === 7 ? d.day.slice(5).replace('-', '/') : d.day.slice(8)}</small>
        </div>)}
      </div>
      {data && days.every(d => !d.token_in && !d.token_out) && <p className="agent-usage-empty">这段时间暂无已记录用量</p>}
      <p className="agent-usage-note">本机工作台已记录的输入 + 输出 Token，含思考消耗。按本地日期统计，包含今天；中断或未返回用量的请求不估算，不代表账户账单。</p>
    </div>}
  </section>;
}

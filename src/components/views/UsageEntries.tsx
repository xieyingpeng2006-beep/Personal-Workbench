import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getUsageEntryPage } from "../../lib/db";
import { Icon } from "../../lib/icons";
import {
  quotaError, usageDateTime, usageIdentity, usageNumber, usageProviderLabel,
  USAGE_PAGE_SIZE, type UsageEntry, type UsageFilter,
} from "../../lib/usageCenter";

export function UsageEntryTable({ entries, modelLabel }: { entries: UsageEntry[]; modelLabel: (model: string) => string }) {
  return <table className="uc-table uc-entry-table">
    <thead><tr><th scope="col">调用时间</th><th scope="col">服务商 / 模型</th><th scope="col">思考档位</th>
      <th scope="col">输入 Token</th><th scope="col">输出 Token</th><th scope="col">耗时</th></tr></thead>
    <tbody>{entries.map(row => {
      const { provider, name } = usageIdentity(row.model);
      return <tr key={row.id}>
        <td>{usageDateTime(row.created_at)}</td><td title={name}><small>{usageProviderLabel(provider)}</small>{modelLabel(row.model)}</td>
        <td>{row.profile === "none" ? "默认" : row.profile || "—"}</td>
        <td>{usageNumber(row.token_in)}</td><td>{usageNumber(row.token_out)}</td><td>{usageNumber(row.latency_ms)} ms</td>
      </tr>;
    })}</tbody>
  </table>;
}

export function UsageEntriesDialog({ filter, total, revision, modelLabel, onClose }: {
  filter: UsageFilter; total: number; revision: number; modelLabel: (model: string) => string; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [selectedPage, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ page: number; entries: UsageEntry[] }>();
  const [error, setError] = useState("");
  const pageCount = Math.max(1, Math.ceil(total / USAGE_PAGE_SIZE));
  const page = Math.min(selectedPage, pageCount - 1);
  const pending = result?.page !== page && !error;

  useLayoutEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);
  useEffect(() => {
    let active = true;
    setError("");
    void getUsageEntryPage(filter, page).then(entries => {
      if (active) setResult({ page, entries });
    }).catch(reason => { if (active) setError(quotaError(reason)); });
    return () => { active = false; };
  }, [filter, page, revision, retry]);
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [result?.page]);

  const displayedPage = result?.page ?? page;
  const start = displayedPage * USAGE_PAGE_SIZE + 1;
  const end = start + (result?.entries.length ?? 0) - 1;
  const model = filter.model ? modelLabel(filter.model) : "全部模型";

  return <dialog ref={dialog} className="uc-entry-dialog" aria-modal="true" aria-labelledby="uc-entry-title" onClose={onClose}>
    <header className="uc-entry-head">
      <span className="uc-heading-icon" aria-hidden="true"><Icon name="chart" size={22} /></span>
      <div>
        <h2 id="uc-entry-title">全部调用明细</h2>
        <p className="uc-entry-scope">{filter.from} 至 {filter.to} · {filter.provider ? usageProviderLabel(filter.provider) : "全部服务商"} · {model}</p>
      </div>
      <button className="btn btn-ghost btn-sm uc-entry-close" aria-label="关闭调用明细"
        onClick={() => dialog.current?.close()}><Icon name="close" size={20} /></button>
    </header>
    {error && <div className="uc-entry-error" role="alert">{error}<button className="btn btn-soft btn-sm" onClick={() => { setError(""); setRetry(v => v + 1); }}>重试</button></div>}
    <div className="uc-entry-body uc-table-scroll" aria-label="完整调用明细表" aria-busy={pending} ref={scroll} tabIndex={0}>
      {result?.entries.length ? <UsageEntryTable entries={result.entries} modelLabel={modelLabel} /> :
        <p className="uc-empty">{pending ? "正在读取调用明细…" : error ? "调用明细暂不可用。" : "此范围内暂无调用记录。"}</p>}
    </div>
    <footer className="uc-entry-footer">
      <span className="uc-muted" role="status">{pending ? "正在读取…" : end >= start ? `第 ${usageNumber(start)}–${usageNumber(end)} 条 · 共 ${usageNumber(total)} 条` : `共 ${usageNumber(total)} 条`}</span>
      <div className="uc-page">
        <button className="btn btn-soft btn-sm" disabled={pending || page === 0} onClick={() => { setError(""); setPage(page - 1); }}>上一页</button>
        <span>{displayedPage + 1} / {pageCount}</span>
        <button className="btn btn-soft btn-sm" disabled={pending || page + 1 >= pageCount} onClick={() => { setError(""); setPage(page + 1); }}>下一页</button>
      </div>
    </footer>
  </dialog>;
}
